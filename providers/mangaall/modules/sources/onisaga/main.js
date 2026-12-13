// OniSaga RPC adapter, independently implemented from the public request/DTO
// conventions documented by Amqx/sources, multi.onisaga (Apache-2.0/MIT).
// No age-gate automation, challenge solving, cookies, or alternate origins.
import { makeClient, safeText, sourceId, chapterNumber, dateMillis } from "../mangadot/modules/http.js";
import { exactLookupTitleMatches } from "../../router.js";

const ORIGIN = "https://onisaga.com";
const CDN = "https://media.onisaga.com";
const SOURCE = "onisaga";
const LANG = { en: "en", "pt-br": "pt-BR", pt: "pt", es: "es" };
const ROUTES = ["catalog/browse", "catalog/detail", "chapters/index", "chapters/select", "reader/bootstrap"];
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9-]{1,100}$/;
const MAX_ROWS = 16000;
const MAX_BYTES = 40 * 1024;
function requireId(value, pattern = ID) {
  if (typeof value !== "string" || !pattern.test(value)) throw Error("MangaAll invalid API response");
  return value;
}
function facet(value) {
  if (!Object.hasOwn(LANG, value)) throw Error("MangaAll unsupported language");
  return LANG[value];
}
function bytes(value) {
  let total = 0;
  for (const point of value) {
    const n = point.codePointAt(0);
    total += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
  }
  return total;
}
function cursor(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !value.length || value.length > 4096 || /[\x00-\x1f\x7f]/u.test(value)) {
    throw Error("MangaAll invalid cursor");
  }
  return value;
}
function fingerprint(rows) {
  let hash = 2166136261;
  const text = JSON.stringify(rows);
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function trustedImage(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 2048 ||
      /[\\\x00-\x20\x7f]/u.test(raw)) throw Error("MangaAll untrusted image origin");
  const value = raw.startsWith("/") && !raw.startsWith("//") ? ORIGIN + raw : raw;
  const match = /^(https:\/\/[a-z0-9.-]+)(\/[^?#]*)(?:\?[^#]*)?$/u.exec(value);
  if (!match || ![ORIGIN, CDN].includes(match[1]) ||
      /%(?:2e|2f|5c)/i.test(match[2]) || match[2].split("/").some(x => x === "." || x === "..")) throw Error("MangaAll untrusted image origin");
  return value;
}
export function createOniSagaHttpTransport(request = makeClient(ORIGIN, ROUTES.map(x => "/api/rpc/" + x))) {
  return async (route, input) => {
    if (!ROUTES.includes(route)) throw Error("MangaAll unsupported endpoint");
    const envelope = await request("POST", "/api/rpc/" + route, [], { json: input });
    if (envelope?.error || !envelope?.json || typeof envelope.json !== "object") throw Error("MangaAll invalid API response");
    return envelope.json;
  };
}
function responseStatus(error) {
  const match = /^MangaAll HTTP ([1-5][0-9]{2})$/.exec(error?.message || "");
  return Number.isInteger(error?.httpStatus) ? error.httpStatus : match ? Number(match[1]) : null;
}

function terminalHttpError(status) {
  const error = Error("MangaAll HTTP " + status);
  error.httpStatus = status;
  return error;
}

export function createOniSagaAdapter(rpc = createOniSagaHttpTransport()) {
  let terminalStatus = null;
  const operations = Object.freeze({
    "catalog/browse": "SEARCH", "catalog/detail": "DETAIL",
    "chapters/index": "INVENTORY", "chapters/select": "CHAPTER_SELECTION",
    "reader/bootstrap": "READER_ACCESS",
  });
  async function guardedRpc(route, input) {
    if (terminalStatus !== null) throw terminalHttpError(terminalStatus);
    try {
      return await rpc(route, input);
    } catch (error) {
      const status = responseStatus(error);
      if (error instanceof Error && status !== null) error.sourceHttpOperation = operations[route];
      if (status === 301 || status === 403) terminalStatus = status;
      throw error;
    }
  }

  async function detail(slug) {
    const data = await guardedRpc("catalog/detail", { slug });
    if (data?.slug !== slug || !safeText(data.canonical_title, 160) ||
        !Array.isArray(data.reading?.languages)) throw Error("MangaAll invalid API response");
    requireId(data.reading.workId);
    return data;
  }
  function scopeFor(data, lang) {
    const reading = data.reading;
    const matching = reading.languages.filter(s => s?.language === lang);
    for (const scope of matching) {
      requireId(scope.streamId);
      if (scope.editionId != null) requireId(scope.editionId);
      if (!Number.isInteger(scope.readableUnits) || scope.readableUnits < 0 || scope.readableUnits > MAX_ROWS) throw Error("MangaAll invalid API response");
    }
    const scopes = matching.filter(s => s.readableUnits > 0);
    if (!scopes.length) return null;
    if (scopes.length === 1) return scopes[0];
    const preferred = scopes.filter(s => s.streamId === reading.defaultScope?.streamId &&
      (s.editionId ?? null) === (reading.defaultScope?.editionId ?? null));
    if (preferred.length !== 1) throw Error("MangaAll ambiguous source edition");
    return preferred[0];
  }
  async function lookup(input) {
    const lang = facet(input?.requestedLanguage);
    const q = safeText(input?.titles?.[0], 160);
    if (!q) throw Error("MangaAll missing lookup title");
    const page = input.cursor == null ? 1 : Number(input.cursor);
    if (!Number.isInteger(page) || page < 1 || page > 8 ||
        (input.cursor != null && String(page) !== input.cursor)) throw Error("MangaAll invalid cursor");
    // Replay bounded opaque upstream cursors rather than truncating signed
    // cursors to the router's 64-character per-source cursor budget.
    let next = null, result;
    const visited = new Set();
    for (let index = 1; index <= page; index++) {
      result = await guardedRpc("catalog/browse", { q, languages: [lang], ratings: ["safe", "suggestive"],
        readable: true, sort: "relevance", limit: 42, ...(next == null ? {} : { cursor: next }) });
      if (!Array.isArray(result?.items) || result.items.length > 42) throw Error("MangaAll invalid API response");
      next = cursor(result.nextCursor);
      if (next !== null && (visited.has(next) || result.items.length === 0)) throw Error("MangaAll invalid cursor");
      if (next !== null) visited.add(next);
      if (index < page && next === null) throw Error("MangaAll invalid cursor");
    }
    const items = [], seen = new Set();
    let details = 0, previews = 0;
    for (const row of result.items) {
      const slug = requireId(row?.slug, SLUG), title = safeText(row.title, 160);
      if (!title || seen.has(slug)) throw Error("MangaAll invalid API response");
      seen.add(slug);
      const item = { externalWorkId: SOURCE + ":" + slug, title, language: null, url: ORIGIN + "/title/" + slug };
      if (details < 3 && exactLookupTitleMatches(input.titles, title)) {
        details++;
        try {
          const data = await detail(slug);
          item.title = safeText(data.canonical_title, 160);
          item.aliases = title === item.title ? [] : [title];
          const names = [...new Set((Array.isArray(data.credits) ? data.credits : [])
            .filter(c => ["story", "author", "story_and_art", "original_creator"].includes(c?.role))
            .map(c => typeof c.name === "string" ? c.name.trim() : ""))];
          item.authors = names.length <= 8 && names.every(n => n.length > 0 && n.length <= 128) ? names : [];
          item.detailOutcome = item.aliases.length ? "VERIFIED_WITH_ALIASES" : "VERIFIED_NO_ALIASES";
          if (input.coverageEvidenceVersion === 1 && item.authors.length && previews < 1) {
            previews++;
            try {
              const {rows, more} = await inventory(slug, lang, input.requestedLanguage, data, 1);
              const sample = rows.slice(0, 200);
              const numbers = sample.map(row => row.rawNumber).filter(n => n !== null && n <= 1000000).map(n => Math.round(n * 1000));
              if (sample.length) {
                item.coverageOutcome = "OBSERVED";
                item.coverageObservedCount = sample.length;
                item.coverageHasMore = more || rows.length > sample.length;
                if (numbers.length) {
                  item.coverageMinMilli = Math.min(...numbers);
                  item.coverageMaxMilli = Math.max(...numbers);
                }
              } else if (!more) {
                item.coverageOutcome = "EMPTY";
                item.coverageObservedCount = 0;
                item.coverageHasMore = false;
              } else item.coverageOutcome = "UNKNOWN";
            } catch (error) {
              if ([401, 403, 429].includes(error?.httpStatus)) throw error;
              item.coverageOutcome = "FAILED";
            }
          }
        } catch (error) {
          if ([401, 403, 429].includes(error?.httpStatus)) throw error;
          item.detailOutcome = "DETAIL_FAILED";
          if (Number.isInteger(error?.httpStatus) && error.httpStatus >= 100 && error.httpStatus <= 599) {
            item.detailHttpStatus = error.httpStatus;
          }
        }
      }
      items.push(item);
    }
    if (next !== null && page === 8) throw Error("MangaAll lookup cursor budget exhausted");
    return { items, nextCursor: next === null ? null : String(page + 1) };
  }
  function selectionInput(data, scope, ids) {
    return { workId: data.reading.workId, streamId: scope.streamId, editionId: scope.editionId ?? null,
      chapterIds: ids, language: scope.language, preferenceVersion: 0 };
  }
  async function selections(data, scope, ids) {
    const result = await guardedRpc("chapters/select", selectionInput(data, scope, ids));
    if (!Array.isArray(result?.items) || result.items.length > ids.length) throw Error("MangaAll invalid API response");
    const map = new Map();
    for (const row of result.items) {
      if (!ids.includes(row?.chapterId) || map.has(row.chapterId) || !Array.isArray(row.candidates)) throw Error("MangaAll invalid API response");
      map.set(row.chapterId, row);
    }
    return map;
  }
  async function inventory(slug, lang, canonicalLanguage, detailData = null, pageLimit = 81) {
    const data = detailData ?? await detail(slug), scope = scopeFor(data, lang);
    if (!scope) return {rows: [], more: false};
    const rows = [], units = new Set(), releases = new Set(), cursors = new Set();
    let next = null, fetchedPages = 0;
    do {
      fetchedPages++;
      const result = await guardedRpc("chapters/index", { workId: data.reading.workId, streamId: scope.streamId,
        ...(scope.editionId == null ? {} : { editionId: scope.editionId }),
        lang, order: "desc", limit: 200, ...(next == null ? {} : { cursor: next }) });
      if (!Array.isArray(result?.items) || result.items.length > 200) throw Error("MangaAll invalid API response");
      next = cursor(result.nextCursor);
      if (next !== null && (cursors.has(next) || !result.items.length)) throw Error("MangaAll invalid cursor");
      if (next !== null) cursors.add(next);
      if (cursors.size > 80) throw Error("MangaAll invalid response size");
      const missing = result.items.filter(u => u?.selection == null && u?.readableCandidateCount !== 0).map(u => requireId(u.id));
      const fallback = missing.length ? await selections(data, scope, missing) : new Map();
      for (const unit of result.items) {
        const unitId = requireId(unit?.id);
        if (units.has(unitId) || units.size >= MAX_ROWS) throw Error("MangaAll invalid API response");
        units.add(unitId);
        const selection = unit.selection ?? fallback.get(unitId);
        if (selection == null) {
          if (unit.readableCandidateCount === 0) continue;
          throw Error("MangaAll invalid API response");
        }
        if (selection.chapterId && selection.chapterId !== unitId || !Array.isArray(selection.candidates)) throw Error("MangaAll invalid API response");
        for (const release of selection.candidates) {
          if (release?.isReadable !== true) continue;
          const releaseId = requireId(release.id);
          if (releases.has(releaseId) || rows.length >= MAX_ROWS) throw Error("MangaAll invalid API response");
          releases.add(releaseId);
          const number = chapterNumber(unit.number);
          const volume = chapterNumber(unit.volume);
          const validVolume = volume !== null && Number.isInteger(volume) && volume > 0 ? volume : null;
          const label = safeText(release.label ?? unit.label, 512);
          const title = safeText(release.title ?? unit.title, 512) || null;
          const groupIds = Array.isArray(release.groupIds) ? release.groupIds : [];
          const groups = Array.isArray(data.reading.groups) ? data.reading.groups : [];
          rows.push({ providerChapterId: SOURCE + ":" + slug + ":" + unitId + ":" + releaseId,
            rawLabel: (validVolume === null ? "" : "Vol. " + validVolume + " ") + (label || (number === null ? "Unnumbered source entry" : "Ch. " + number)),
            rawNumber: number, ...(validVolume === null ? {} : { volume: validVolume }), title, language: canonicalLanguage,
            scanlationGroup: groups.filter(g => groupIds.includes(g.id)).map(g => safeText(g.name, 160)).filter(Boolean).join(", ").slice(0, 160) || null,
            releaseDateMillis: dateMillis(release.readableAt ?? release.publishedAt) });
        }
      }
    } while (next !== null && fetchedPages < pageLimit);
    if (next !== null && pageLimit === 81) throw Error("MangaAll inventory budget exhausted");
    return {rows, more: next !== null};
  }
  async function chapters(input) {
    const slug = requireId(sourceId(SOURCE, input?.binding?.externalWorkId), SLUG);
    const canonicalLanguage = input.binding.facetId, lang = facet(canonicalLanguage);
    const {rows} = await inventory(slug, lang, canonicalLanguage), generation = fingerprint(rows);
    const prefix = "o1:" + slug + ":" + canonicalLanguage + ":";
    let offset = 0;
    if (input.cursor != null) {
      if (typeof input.cursor !== "string" || !input.cursor.startsWith(prefix)) throw Error("MangaAll invalid cursor");
      const match = /^([a-f0-9]{8}):([1-9][0-9]{0,4})$/.exec(input.cursor.slice(prefix.length));
      if (!match || match[1] !== generation || Number(match[2]) >= rows.length) throw Error("MangaAll inventory changed");
      offset = Number(match[2]);
    }
    const items = [];
    let used = 0;
    while (offset + items.length < rows.length && items.length < 100) {
      const row = rows[offset + items.length], size = bytes(JSON.stringify(row)) + 1;
      if (size > MAX_BYTES) throw Error("MangaAll invalid response size");
      if (used + size > MAX_BYTES) break;
      used += size; items.push(row);
    }
    const end = offset + items.length;
    return { items, nextCursor: end < rows.length ? prefix + generation + ":" + end : null };
  }
  async function pages(input) {
    const slug = requireId(sourceId(SOURCE, input?.binding?.externalWorkId), SLUG);
    const lang = facet(input.binding.facetId);
    const prefix = SOURCE + ":" + slug + ":";
    if (typeof input.providerChapterId !== "string" || !input.providerChapterId.startsWith(prefix)) throw Error("MangaAll chapter source mismatch");
    const parts = input.providerChapterId.slice(prefix.length).split(":");
    if (parts.length !== 2) throw Error("MangaAll invalid chapter ID");
    const [unitId, releaseId] = parts.map(x => requireId(x));
    const data = await detail(slug), scope = scopeFor(data, lang);
    if (!scope) throw Error("MangaAll chapter language mismatch");
    const selected = (await selections(data, scope, [unitId])).get(unitId);
    if (!selected?.candidates.some(r => r.id === releaseId && r.isReadable === true)) throw Error("MangaAll chapter work mismatch");
    const record = await guardedRpc("reader/bootstrap", { releaseId });
    const raw = record?.manifest?.pages;
    if (!Array.isArray(raw) || !raw.length || raw.length > 5000) throw Error("MangaAll invalid page metadata");
    const seen = new Set(), orders = new Set();
    const ordered = raw.map(row => {
      const url = trustedImage(row?.url), ord = row?.ord;
      if (!Number.isInteger(ord) || ord < 0 || orders.has(ord) || seen.has(url)) throw Error("MangaAll invalid page metadata");
      orders.add(ord); seen.add(url); return { ord, url };
    }).sort((a, b) => a.ord - b.ord);
    if (ordered.some((row, i) => row.ord !== ordered[0].ord + i)) throw Error("MangaAll invalid page metadata");
    const pages = ordered.map(row => ({ url: row.url, headers: { Referer: ORIGIN + "/" } }));
    if (bytes(JSON.stringify(pages)) > MAX_BYTES) throw Error("MangaAll invalid response size");
    return { type: "page_list", pages };
  }
  return Object.freeze({ lookup, chapters, pages, readingReady: true });
}
export default { reading: createOniSagaAdapter() };
