/*
 * Portions adapted from the MangaFire extension in keiyoushi/extensions-source
 * (Apache-2.0), substantially modified for the Tsuzuki Provider Platform.
 * See assets/THIRD_PARTY_NOTICES.txt.
 */

import { BASE_URL, chaptersForTitle, pagesForChapter, searchTitles, titleDetails, isTerminalMangaFireFailure } from "./modules/api.js";
import { lookupTitleMatches } from "../../router.js";

const LANGUAGES = new Set(["en", "pt-br", "pt", "es"]);
function languageFacet(value) {
  const language = value == null ? "en" : cleanText(value).toLowerCase();
  if (!LANGUAGES.has(language)) throw new Error("MangaFire unsupported language");
  return language;
}
const MAX_LOOKUP_TITLES = 3;
const MAX_LOOKUP_RESULTS = 20;
const MAX_LOOKUP_SOURCE_PAGES = 8;
const MAX_ALIAS_DETAIL_LOOKUPS = 5;
const MAX_COVERAGE_PROBES = 3;
const MAX_ALIASES = 32;

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Never synthesize an alias from similar spelling. Only the source's own
// explicitly supplied title metadata can attest a different canonical name.
function explicitAliases(item) {
  const values = [item?.aliases, item?.alternativeTitles, item?.altTitles, item?.otherNames, item?.synonyms];
  const names = [];
  for (const value of values) {
    const entries = Array.isArray(value) ? value : [];
    for (const entry of entries) {
      const name = cleanText(typeof entry === "string" ? entry : entry?.title ?? entry?.name);
      if (name && name.length <= 1024 && !names.includes(name)) names.push(name);
      if (names.length >= MAX_ALIASES) return names;
    }
  }
  return names;
}

// Only a verified detail response can attest author names for editorial corroboration.
// They cannot be inferred from a title, URL, or candidate rank.
function sourceAttestedAuthors(item) {
  if (!Array.isArray(item?.authors)) return [];
  return [...new Set(item.authors
    .map((entry) => cleanText(typeof entry === "string" ? entry : entry?.title ?? entry?.name))
    .filter((name) => name.length > 0 && name.length <= 128))].slice(0, 8);
}

function normalizedTitle(value) {
  return cleanText(value).toLowerCase().replace(/\s+/g, " ");
}

// Used only to decide whether optional identity detail enrichment is needed.
// The Host remains the sole authority for accepting an editorial edition.
const EDITION_HINTS = ["colored", "coloured", "full color", "full colour", "omnibus", "one shot", "oneshot", "special edition"];
function hasSourceEditionQualifier(item) {
  const base = normalizedTitle(item?.title);
  if (!base) return false;
  return explicitAliases(item).some((alias) => {
    const normalized = normalizedTitle(alias);
    const suffix = normalized.slice(base.length);
    return normalized.startsWith(base) &&
      (suffix.startsWith(" ") || suffix.startsWith("(") || suffix.startsWith("[")) &&
      EDITION_HINTS.some((hint) => suffix.includes(hint));
  });
}

async function verifiedLookupAliases(item, requestedTitle, remainingDetails, forcePrimaryDetail = false) {
  const direct = explicitAliases(item);
  if (!forcePrimaryDetail &&
      (direct.length > 0 || normalizedTitle(item?.title) === normalizedTitle(requestedTitle))) {
    return { aliases: direct, detailsUsed: 0, detailOutcome: "NOT_NEEDED" };
  }
  if (remainingDetails <= 0) {
    return { aliases: direct, detailsUsed: 0, detailOutcome: "BUDGET_EXHAUSTED" };
  }
  const hid = cleanText(item?.hid);
  if (!hid) return { aliases: direct, detailsUsed: 0, detailOutcome: "IDENTITY_MISMATCH" };
  try {
    const response = await titleDetails(hid);
    // A detail response is accepted only when its primary title corroborates
    // the search hit. If it disagrees, do not attach potentially foreign aliases.
    const record = response?.data;
    if (!record || !cleanText(record.title)) {
      return { aliases: direct, detailsUsed: 1, detailOutcome: "INVALID_RESPONSE" };
    }
    if ((cleanText(record.hid) && cleanText(record.hid) !== hid) ||
      normalizedTitle(record.title) !== normalizedTitle(item.title)) {
      return { aliases: direct, detailsUsed: 1, detailOutcome: "IDENTITY_MISMATCH" };
    }
    const aliases = [...new Set([...direct, ...explicitAliases(record)])].slice(0, MAX_ALIASES);
    return {
      aliases,
      detailsUsed: 1,
      detailOutcome: aliases.length > 0 ? "VERIFIED_WITH_ALIASES" : "VERIFIED_NO_ALIASES",
      // Chapter count is source-attested only when returned by this exact HID's
      // verified detail record, never inferred from a search result's rank.
      chapterCount: sourceReportedChapterCount(record),
      // Require a positive matching HID before crossing the richer V2
      // identity boundary; a missing HID is not corroboration.
      authors: cleanText(record.hid) === hid ? sourceAttestedAuthors(record) : [],
    };
  } catch (error) {
    if (isTerminalMangaFireFailure(error)) throw error;
    // A failing optional detail lookup cannot create a false work binding.
    // Only closed reasons and a verified HTTP status are allowed to cross the
    // Provider boundary. Never return upstream error messages or response bodies.
    const statusMatch = /^MangaFire API request failed with HTTP ([1-5][0-9]{2})$/.exec(cleanText(error?.message));
    const httpStatus = Number.isInteger(error?.httpStatus)
      ? error.httpStatus
      : statusMatch ? Number(statusMatch[1]) : null;
    const challenge = error?.challengeRequired === true || httpStatus === 403;
    return {
      aliases: direct,
      detailsUsed: 1,
      detailOutcome: challenge ? "CHALLENGE_BLOCKED" : "DETAIL_FAILED",
      ...(Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
        ? { detailHttpStatus: httpStatus } : {}),
    };
  }
}

// Only the exact MangaFire title route can authorize a direct source selection.
// Never turn an arbitrary URL or a lookalike host into a Provider binding.
function titleIdFromSourceUrl(value) {
  const match = /^https:\/\/mangafire\.to\/title\/([a-z0-9]{2,64})(?:-[a-z0-9]+)*\/?$/i.exec(value);
  return match ? match[1] : null;
}

// Counts must be literal source metadata, not inferred from a search page,
// last chapter number, chapter IDs or the number of visible candidates.
function sourceReportedChapterCount(item) {
  const value = item?.chapterCount ?? item?.chaptersCount;
  return Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;
}

function titleUrl(item) {
  const hid = cleanText(item.hid);
  const slug = cleanText(item.slug);
  return `${BASE_URL}/title/${hid}${slug ? `-${slug}` : ""}`;
}

function preferChapterVariant(candidate, current) {
  const candidateOfficial = cleanText(candidate?.type).toLowerCase() === "official";
  const currentOfficial = cleanText(current?.type).toLowerCase() === "official";
  if (candidateOfficial !== currentOfficial) return candidateOfficial;

  const candidateCreatedAt = Number(candidate?.createdAt);
  const currentCreatedAt = Number(current?.createdAt);
  if (Number.isFinite(candidateCreatedAt) && Number.isFinite(currentCreatedAt) && candidateCreatedAt !== currentCreatedAt) {
    return candidateCreatedAt > currentCreatedAt;
  }

  return Number(candidate?.id) < Number(current?.id);
}

function verifiedItems(response, capability) {
  if (!response || !Array.isArray(response.items)) {
    throw new Error(`MangaFire ${capability} invalid items array`);
  }
  return response.items;
}

// MangaFire occasionally inserts whole volumes as numbered chapter zero.
// Explicit "Volume 112" and "Volume 112 Extra/Bundle" are containers, not
// ordinary chapters. Filter before choosing official/newer source variants;
// retain unrelated genuine Prologue, Ch. 0 and separately numbered volumes.
function isMisnumberedVolumeContainer(item) {
  return item?.number != null &&
    item.number !== "" &&
    Number(item.number) === 0 &&
    /^vol(?:ume)?[.]?[ \t]*[0-9]+(?:$|[ \t:.-].*)/i.test(cleanText(item?.name));
}

// A numeric source field may represent an unordered preview, fan scene,
// redraw or other bonus, especially below Chapter 1. The Host must not
// manufacture a canonical "Ch. 0.x" identity when the source-authored name
// supplies no corresponding number/prologue signal. Preserve the chapter
// observation (ID, raw number, title): changing only rawLabel to the source
// text lets the Host retain provisional evidence without auto-promoting it.
function earlyChapterNameAttested(name, number, volume) {
  if (volume != null || number >= 1 || number < 0 || !name) return true;
  if (number === 0 &&
      /^(?:prologue|prologo|intro|introduction|preface|pilot)(?:\b|[\s:.-])/i.test(name)) {
    return true;
  }
  const explicit = /^(?:(?:ch(?:apter)?|cap[ií]tulo)\.?\s*)?(0(?:\.\d+)?)(?=$|[\s:.-])/i.exec(name);
  return explicit != null && Number(explicit[1]) === number;
}

function sourceChapterVolume(item) {
  const raw = item?.volume;
  if (raw == null || raw === "") return null;
  const volume = Number(raw);
  if (!Number.isInteger(volume) || volume < 0 || volume > 10000) {
    throw new Error("MangaFire chapters invalid volume");
  }
  return volume;
}

function mergeChapterVariants(items) {
  const selected = new Map();
  for (const item of items) {
    const rawNumber = item?.number;
    const number = Number(rawNumber);
    if (rawNumber == null || rawNumber === "" || !Number.isFinite(number)) {
      throw new Error("MangaFire chapters invalid items number");
    }
    if (item?.id == null || String(item.id).trim() === "") {
      throw new Error("MangaFire chapters invalid items id");
    }
    // A chapter number can restart across volumes. Only compare official/fan
    // variants within the same attested volume (or both unknown).
    const volume = sourceChapterVolume(item);
    const key = `${volume == null ? "?" : volume}:${number}`;
    const current = selected.get(key);
    if (current == null || preferChapterVariant(item, current)) {
      selected.set(key, item);
    }
  }
  return Array.from(selected.values());
}

// An opt-in, read-only preview of the first requested-language chapter page for one
// source HID. The count and number range describe ONLY observed items on that
// page. They are not the canonical chapter total or proof of an edition.
// No Provider binding, Reader page, or chapter evidence is ever persisted here.
async function sourceCoveragePreview(externalWorkId, language) {
  try {
    const page = await chaptersForTitle(externalWorkId, language, 1);
    // A read-only profile can influence automatic source selection. Require the
    // same minimum chapter identity contract as a real chapter inventory:
    // malformed pages or missing chapter IDs are not observable coverage.
    if (!page || !Array.isArray(page.items) || page.items.length > 200) {
      return { coverageOutcome: "INVALID_RESPONSE" };
    }
    const rows = page.items.filter((entry) => {
      const facet = cleanText(entry?.language).toLowerCase();
      return !facet || facet === language;
    });
    // A foreign-language-only response to a scoped request cannot
    // certify that the requested source inventory is empty. The API may
    // have ignored the facet; preserve INCONCLUSIVE source evidence.
    if (page.items.length > 0 && rows.length === 0) {
      return { coverageOutcome: "INVALID_RESPONSE" };
    }
    const numbers = rows.map((entry) => Number(entry?.number));
    if (rows.some((entry) => entry == null || entry.id == null ||
      String(entry.id).trim() === "" || entry.number == null ||
      entry.number === "") ||
      numbers.some((n) => !Number.isFinite(n) || n < 0 ||
      !Number.isSafeInteger(Math.round(n * 1000)) ||
      Math.abs(n * 1000 - Math.round(n * 1000)) > 0.000001)) {
      return { coverageOutcome: "INVALID_RESPONSE" };
    }
    const meta = page?.meta ?? {};
    const lastPage = meta.lastPage == null ? null : Number(meta.lastPage);
    const hasMore = typeof meta.hasNext === "boolean" ? meta.hasNext
      : Number.isInteger(lastPage) && lastPage >= 1 ? lastPage > 1 : null;
    // An empty page is not a definitive empty source unless pagination
    // expressly attests that there is no next page. Do not infer completeness.
    const outcome = rows.length > 0 ? "OBSERVED" :
      hasMore === false ? "EMPTY" : "UNKNOWN";
    return {
      coverageOutcome: outcome,
      coverageObservedCount: rows.length,
      ...(hasMore == null ? {} : { coverageHasMore: hasMore }),
      ...(numbers.length === 0 ? {} : {
        coverageMinMilli: Math.round(Math.min(...numbers) * 1000),
        coverageMaxMilli: Math.round(Math.max(...numbers) * 1000),
      }),
    };
  } catch (error) {
    if (isTerminalMangaFireFailure(error)) throw error;
    // The chapter API may fail or challenge; never treat that as zero chapters,
    // and never emit an upstream URL, response body or exception message.
    const status = Number(error?.httpStatus);
    return {
      coverageOutcome: error?.challengeRequired === true || status === 403
        ? "CHALLENGE_BLOCKED" : "FAILED",
    };
  }
}

// A cursor is only a bounded continuation hint for this exact lookup input.
// The non-cryptographic scope tag detects a changed query/facet; it grants no
// access and cannot attest identity. Every returned candidate still goes
// through exact source/title checks.
function lookupScope(titles, language) {
  const input = JSON.stringify([language, titles.map(cleanText)]);
  let scope = 2166136261;
  for (let i = 0; i < input.length; i++) {
    scope = Math.imul(scope ^ input.charCodeAt(i), 16777619) >>> 0;
  }
  return scope.toString(16).padStart(8, "0");
}

function readLookupCursor(cursor, titles, language) {
  if (cursor == null) return { titleIndex: 0, page: 1, matched: false };
  const match = typeof cursor === "string"
    ? /^mf-search:(en|pt-br|pt|es):([a-f0-9]{8}):([0-2]):([1-9][0-9]?):([01])$/.exec(cursor)
    : null;
  if (!match || match[1] !== language || match[2] !== lookupScope(titles, language) ||
      Number(match[3]) >= titles.length || !cleanText(titles[Number(match[3])]) || Number(match[4]) < 2 ||
      Number(match[4]) > MAX_LOOKUP_SOURCE_PAGES + 1) {
    throw new Error("MangaFire lookup cursor is invalid");
  }
  // Keep a continuation at the bound, not a false completed lookup; the
  // next attempt reports a closed failure before any network operation.
  if (Number(match[4]) > MAX_LOOKUP_SOURCE_PAGES) {
    throw new Error("MangaFire lookup page budget exhausted");
  }
  return { titleIndex: Number(match[3]), page: Number(match[4]), matched: match[5] === "1" };
}

function nextLookupCursor(titles, language, titleIndex, page, matched) {
  return `mf-search:${language}:${lookupScope(titles, language)}:${titleIndex}:${page + 1}:${matched ? 1 : 0}`;
}

async function lookupUnchecked(input) {
  const language = languageFacet(input?.requestedLanguage);
  // Compatibility with strict older Host decoders: edition enrichment is
  // always active, but new response keys require an explicit capability opt-in.
  const includeDetailDiagnostics = input?.diagnosticsVersion === 1 || input?.diagnosticsVersion === 2;
  const includeEditorialDiagnostics = input?.diagnosticsVersion === 2 || input?.editorialEvidenceVersion === 1;
  const includeCoveragePreview = input?.coverageEvidenceVersion === 1;
  const titles = Array.isArray(input?.titles) ? input.titles.slice(0, MAX_LOOKUP_TITLES) : [];
  const initial = readLookupCursor(input?.cursor, titles, language);
  const seen = new Set();
  const items = [];
  let detailLookups = 0;

  for (let titleIndex = initial.titleIndex; titleIndex < titles.length; titleIndex++) {
    const title = cleanText(titles[titleIndex]);
    if (!title) continue;
    const page = titleIndex === initial.titleIndex ? initial.page : 1;
    const previouslyMatched = titleIndex === initial.titleIndex && initial.matched;

    if (/^https?:\/\//i.test(title)) {
      if (page !== 1) throw new Error("MangaFire lookup cursor is invalid");
      const requestedId = titleIdFromSourceUrl(title);
      if (!requestedId) throw new Error("MangaFire URL must be an exact HTTPS title link");
      const details = await titleDetails(requestedId);
      const record = details?.data;
      if (!record || cleanText(record.hid) !== requestedId || !cleanText(record.title)) {
        throw new Error("MangaFire identity could not be verified from the source");
      }
      return {
        items: [{
          externalWorkId: requestedId,
          title: cleanText(record.title),
          aliases: explicitAliases(record),
          url: titleUrl(record),
          language,
          ...(includeDetailDiagnostics
            ? { detailOutcome: explicitAliases(record).length > 0
              ? "VERIFIED_WITH_ALIASES" : "VERIFIED_NO_ALIASES" }
            : {}),
          ...(!includeDetailDiagnostics || sourceReportedChapterCount(record) == null
            ? {}
            : { chapterCount: sourceReportedChapterCount(record) }),
          ...(includeEditorialDiagnostics ? { authors: sourceAttestedAuthors(record) } : {}),
        }],
        nextCursor: null,
      };
    }

    const response = await searchTitles(title, language, page);
    const hasMore = response?.meta?.hasNext === true;
    const sourceHits = verifiedItems(response, "lookup");
    const query = normalizedTitle(title);
    const attestedMatches = new Set(
      sourceHits
        .filter((item) => cleanText(item?.hid) && cleanText(item?.title))
        .filter((item) =>
          normalizedTitle(item.title) === query ||
          explicitAliases(item).some((alias) => normalizedTitle(alias) === query),
        )
        .map((item) => cleanText(item.hid)),
    );
    // Two or more distinct source-attested exact identities already make
    // automatic edition binding ambiguous. Hydrating unrelated results cannot
    // prove which edition is canonical; save the limited detail budget for a
    // future lookup that might actually disambiguate.
    const ambiguousAttested = attestedMatches.size > 1;
    // Search listings often omit edition aliases even on duplicate primary
    // HIDs. Enrich the exact contenders, not irrelevant search hits, with a
    // strict per-lookup budget. An absent detail response proves no edition.
    const unknownEditionPrimaries = sourceHits
      .filter((item) =>
        cleanText(item?.hid) &&
        normalizedTitle(item?.title) === query &&
        !hasSourceEditionQualifier(item),
      );
    const needsPrimaryDetails = unknownEditionPrimaries.length > 1;
    // A search hit with an exact title does NOT prove another hit lacks a
    // matching alias: the alias may appear only in title details at rank 4/5.
    // Keep the full existing five-detail budget when there is one exact hit.
    // Prune only the unverified tail beyond that budget; never convert a
    // skipped candidate into a positive editorial identity assertion.
    const rankedUnattestedLimit = attestedMatches.size > 0
      ? MAX_ALIAS_DETAIL_LOOKUPS : sourceHits.length;
    for (const [rank, item] of sourceHits.entries()) {
      const externalWorkId = cleanText(item?.hid);
      const candidateTitle = cleanText(item?.title);
      if (!externalWorkId || !candidateTitle || seen.has(externalWorkId)) continue;
      seen.add(externalWorkId);
      const skipUnrelatedDetail =
        (ambiguousAttested || rank >= rankedUnattestedLimit) &&
        !attestedMatches.has(externalWorkId);
      const detail = skipUnrelatedDetail
        ? { aliases: explicitAliases(item), detailsUsed: 0, detailOutcome: "SKIPPED_IRRELEVANT" }
        : await verifiedLookupAliases(
          item,
          title,
          MAX_ALIAS_DETAIL_LOOKUPS - detailLookups,
          (needsPrimaryDetails && normalizedTitle(candidateTitle) === query && !hasSourceEditionQualifier(item)) ||
            (includeEditorialDiagnostics && attestedMatches.has(externalWorkId)),
        );
      detailLookups += detail.detailsUsed;
      items.push({
        externalWorkId,
        title: candidateTitle,
        aliases: detail.aliases,
        ...(includeDetailDiagnostics
          ? {
            detailOutcome: detail.detailOutcome,
            ...(detail.detailHttpStatus == null ? {} : { detailHttpStatus: detail.detailHttpStatus }),
          }
          : {}),
        url: titleUrl(item),
        language,
        ...(includeEditorialDiagnostics && detail.authors?.length > 0
          ? { authors: detail.authors }
          : {}),
        ...(!includeDetailDiagnostics ||
          (detail.chapterCount ?? sourceReportedChapterCount(item)) == null
          ? {}
          : { chapterCount: detail.chapterCount ?? sourceReportedChapterCount(item) }),
      });
      if (items.length >= MAX_LOOKUP_RESULTS) break;
    }

    // Even one source-attested MangaFire HID can be insufficient for a
    // *unified* MangaAll lookup: other internal sources may keep the Host's
    // search PARTIAL. A verified, authored HID may expose first-page
    // coverage for provisional evidence, not an edition binding or Reader grant.
    // Preserve the old multi-contender probe and the explicit opt-in budget.
    if (includeCoveragePreview) {
      const contenders = items.filter((item) =>
        normalizedTitle(item.title) === query ||
        item.aliases.some((alias) => normalizedTitle(alias) === query));
      const singleTrustedFacet = !hasMore && !previouslyMatched && contenders.length === 1 &&
        input?.requestedLanguage === language &&
        includeEditorialDiagnostics &&
        ["VERIFIED_WITH_ALIASES", "VERIFIED_NO_ALIASES"].includes(contenders[0].detailOutcome) &&
        Array.isArray(contenders[0].authors) && contenders[0].authors.length > 0;
      if (contenders.length > 1 || singleTrustedFacet) {
        for (const item of contenders.slice(0, MAX_COVERAGE_PROBES)) {
          Object.assign(item, await sourceCoveragePreview(item.externalWorkId, language));
        }
      }
    }

    // Keep only source-attested titles, aliases or explicit editorial variants.
    // Fuzzy hits on the first spelling must not suppress a later canonical
    // alternative. Discard their HIDs and spent optional detail budget before
    // searching the next provided spelling; never treat them as Reader proof.
    const relevant = items.filter((item) => lookupTitleMatches([title], item));
    if (hasMore) {
      // The router retains this source cursor independently of healthy
      // siblings. An empty filtered page is not proof of absent matches.
      return {
        items: relevant,
        nextCursor: nextLookupCursor(titles, language, titleIndex, page, previouslyMatched || relevant.length > 0),
      };
    }
    if (relevant.length > 0 || previouslyMatched) {
      return { items: relevant, nextCursor: null };
    }
    items.length = 0;
    seen.clear();
    detailLookups = 0;
  }

  return { items, nextCursor: null };
}

// Optional lookup failure envelope for Host diagnosticsVersion 1. A failed
// source lookup is NEVER a completed empty chapter inventory: upgraded Hosts
// must convert lookupFailureCode into a failure before edition matching.
// Older Hosts continue to receive a thrown error. No source error strings,
// URLs, page content or headers cross this boundary.
function sourceLookupFailure(error) {
  const value = cleanText(error?.message);
  const httpStatusMatch = /^MangaFire API request failed with HTTP ([1-5][0-9]{2})$/.exec(value);
  const status = Number.isInteger(error?.httpStatus)
    ? error.httpStatus
    : httpStatusMatch ? Number(httpStatusMatch[1]) : null;
  const code = error?.challengeRequired === true || status === 403
    ? "CHALLENGE_BLOCKED"
    : status != null
      ? "HTTP_ERROR"
      : error instanceof SyntaxError ||
          /^MangaFire (lookup invalid items array|lookup cursor is invalid|identity could not be verified from the source)$/.test(value)
        ? "INVALID_RESPONSE"
        : "UNCLASSIFIED_ERROR";
  const reasonMatch = /^MangaFire v2 ([A-Z0-9_]+)$/.exec(value);
  return {
    items: [],
    nextCursor: null,
    lookupFailureCode: code,
    ...(reasonMatch ? { lookupFailureReason: reasonMatch[1] } : {}),
    ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { lookupHttpStatus: status } : {}),
  };
}

async function lookup(input) {
  try {
    return await lookupUnchecked(input);
  } catch (error) {
    if (input?.diagnosticsVersion !== 1) throw error;
    return sourceLookupFailure(error);
  }
}

async function chapters(input) {
  const binding = input?.binding ?? {};
  const externalWorkId = cleanText(binding.externalWorkId);
  if (!externalWorkId) throw new Error("MangaFire binding is missing externalWorkId");

  const language = languageFacet(binding.facetId);

  // The Host bounds opaque cursors; use the exact HID and language rather than a page-only token.
  const cursorPrefix = `chapters:${language}:${externalWorkId}:`;
  const rawCursor = input?.cursor;
  if (rawCursor != null && (typeof rawCursor !== "string" || !rawCursor.startsWith(cursorPrefix) ||
      !/^[1-9][0-9]{0,4}$/.test(rawCursor.slice(cursorPrefix.length)))) {
    throw new Error("MangaFire chapter cursor is invalid");
  }
  const page = rawCursor == null ? 1 : Number(rawCursor.slice(cursorPrefix.length));
  if (!Number.isInteger(page) || page <= 0 || page > 10000) {
    throw new Error("MangaFire chapter cursor is invalid");
  }

  const response = await chaptersForTitle(externalWorkId, language, page);
  const rawItems = verifiedItems(response, "chapters");
  const result = [];
  // Some MangaFire responses include multiple chapter languages even when the
  // request asks for one facet. Never relabel a foreign chapter or
  // prefer it while deduplicating official/fan versions of the same number.
  const facetItems = rawItems.filter((item) => {
    const sourceLanguage = cleanText(item?.language).toLowerCase();
    return (!sourceLanguage || sourceLanguage === language) &&
      !isMisnumberedVolumeContainer(item);
  });
  if (rawItems.length > 0 && facetItems.length === 0 &&
      rawItems.some((item) =>
        cleanText(item?.language) &&
        cleanText(item.language).toLowerCase() !== language &&
        !isMisnumberedVolumeContainer(item))) {
    throw new Error("MangaFire chapters language mismatch");
  }
  // Exclude mislabeled full volumes *before* choosing official/newest variants:
  // otherwise a "Ch. 0 - Volume 112" can displace a real prologue.
  for (const item of mergeChapterVariants(facetItems)) {
    const id = item?.id == null ? "" : String(item.id);
    const number = Number(item?.number);
    if (!id || !Number.isFinite(number)) continue;

    const itemName = cleanText(item?.name);
    const numberLabel = String(number);
    const volume = sourceChapterVolume(item);
    const sourceLabel = `${volume == null ? "" : `Vol. ${volume} `}Ch. ${numberLabel}`;
    const sourceNumberAttested = earlyChapterNameAttested(itemName, number, volume);
    result.push({
      providerChapterId: id,
      rawLabel: itemName && !sourceNumberAttested
        ? itemName
        : itemName ? `${sourceLabel} - ${itemName}` : sourceLabel,
      rawNumber: number,
      ...(volume == null ? {} : { volume }),
      title: itemName || null,
      language,
      scanlationGroup: cleanText(item?.type) || null,
      releaseDateMillis: Number.isFinite(Number(item?.createdAt)) ? Number(item.createdAt) * 1000 : null,
    });
  }

  const meta = response?.meta ?? {};
  const lastPage = meta.lastPage == null ? null : Number(meta.lastPage);
  const hasLastPage = Number.isInteger(lastPage) && lastPage >= page;
  // Never treat absent/malformed pagination metadata as proof of completeness.
  // In that case continue until the source returns an explicitly empty page.
  // Host collection still bounds the total number of pages and elapsed time.
  if (meta.hasNext === false && hasLastPage && page < lastPage) {
    throw new Error("MangaFire chapters conflicting pagination metadata");
  }
  const hasNext = typeof meta.hasNext === "boolean"
    ? meta.hasNext
    : hasLastPage
      ? page < lastPage
      : rawItems.length > 0;
  return {
    items: result,
    nextCursor: hasNext ? cursorPrefix + String(page + 1) : null,
  };
}

async function pages(input) {
  const providerChapterId = cleanText(input?.providerChapterId);
  if (!providerChapterId) throw new Error("MangaFire page request is missing providerChapterId");

  const binding = input?.binding ?? {};
  const externalWorkId = cleanText(binding.externalWorkId);
  const language = languageFacet(binding.facetId);
  if (!externalWorkId) {
    throw new Error("MangaFire chapter page request has no valid work binding");
  }

  let response;
  try {
    response = await pagesForChapter(providerChapterId);
  } catch (error) {
    if (error?.httpStatus !== 404) throw error;
    // A missing native ID is stale evidence, not permission to select a
    // different chapter by its displayed number. No automatic replacement.
    return { type: "page_failure", pageFailureStage: "STALE_CHAPTER_MAPPING" };
  }
  const data = response?.data;
  if (!data || typeof data !== "object") {
    throw new Error("MangaFire pages response is missing chapter data");
  }
  // The API may omit optional chapter fields. Whenever it does provide work,
  // chapter or language identity, contradictory fields must fail closed
  // rather than supply an unrelated page sequence to the canonical Reader.
  if (data.id != null && String(data.id) !== providerChapterId) {
    throw new Error("MangaFire pages chapter identity mismatch");
  }
  if (cleanText(data.language) && cleanText(data.language).toLowerCase() !== language) {
    throw new Error("MangaFire pages chapter language mismatch");
  }
  // The upstream may also expose numeric database IDs (mangaId/titleId)
  // that are not in the same namespace as the public MangaFire HID.
  // Compare only explicit HID fields against our externally verified work.
  const reportedWorkIds = [
    data.mangaHid, data.titleHid, data.workHid,
    data.manga?.hid, data.title?.hid, data.work?.hid,
  ].filter((value) => value != null && String(value).trim());
  if (reportedWorkIds.some((id) => String(id) !== externalWorkId)) {
    throw new Error("MangaFire pages work identity mismatch");
  }
  const pageItems = data.pages;
  if (!Array.isArray(pageItems) || pageItems.length === 0 || pageItems.length > 5000) {
    throw new Error("MangaFire returned no readable pages");
  }
  const seen = new Set();
  const result = pageItems.map((item) => {
    const url = cleanText(item?.url);
    // Reject the whole malformed manifest rather than silently dropping a
    // missing page and shifting the Reader's page indices.
    if (!url || seen.has(url)) throw new Error("MangaAll invalid page metadata");
    seen.add(url);
    return { url, headers: { Referer: BASE_URL } };
  });
  return { type: "page_list", pages: result };
}

export default {
  reading: {
    readingReady: true,
    lookup,
    chapters,
    pages,
  },
};
