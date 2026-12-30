/*
 * Single-provider MangaAll source dispatcher.
 *
 * The Host sees only app.tsuzuki.mangaall. The source is carried in verified,
 * source-scoped work/chapter IDs, never inferred from the manga's title.
 * All three sources route pages from verified, source-scoped chapter IDs.
 * MangaDex stays development-only until credit, removal and image gates pass.
 */
const SOURCE_IDS = Object.freeze(["mangadex", "mangadot", "mangafire"]);
export const EXPERIMENTAL_SOURCE_IDS = Object.freeze([...SOURCE_IDS, "comick", "mangaball", "atsumaru", "kagane", "onisaga"]);
const KNOWN_SOURCE_IDS = Object.freeze([...EXPERIMENTAL_SOURCE_IDS, "webcomics", "webtoon"]);
export function validateSourceOrder(sources) {
  if (!Array.isArray(sources) || sources.length === 0 ||
      new Set(sources).size !== sources.length ||
      sources.some(source => !KNOWN_SOURCE_IDS.includes(source))) {
    throw new Error("MangaAll invalid source registry");
  }
  return Object.freeze([...sources]);
}
const PROVIDER_ID = "app.tsuzuki.mangaall";
// Runtime output is capped at 64 KiB of UTF-8, not JavaScript UTF-16 code units.
// Leave substantial margin for the response envelope and continuation cursor.
const MAX_CURSOR_LENGTH = 512;
const MAX_LOOKUP_RESULT_BYTES = 48 * 1024;
const MAX_HOST_PAGE_ITEMS = 500;
const MAX_PAGE_ITEMS = 200;
const MANGADEX_PAGE_FAILURE_STAGES = new Set([
  "INVALID_CHAPTER_ID",
  "CHAPTER_DETAIL_REQUEST_FAILED",
  "CHAPTER_WORK_MISMATCH",
  "CHAPTER_LANGUAGE_MISMATCH",
  "EXTERNAL_CHAPTER",
  "AT_HOME_REQUEST_FAILED",
  "UNTRUSTED_IMAGE_ORIGIN",
  "INVALID_PAGE_METADATA",
]);

function utf8ByteLength(value) {
  let bytes = 0;
  for (const point of value) {
    const code = point.codePointAt(0);
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}
const MAX_SOURCE_CURSOR_LENGTH = 64;
const FIRE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SOURCE_LANGUAGES = Object.freeze({
  mangadex: new Set(["en", "pt-br", "pt", "es"]),
  mangadot: new Set(["en", "pt-br", "pt", "es"]),
  mangafire: new Set(["en", "pt-br", "pt", "es"]),
  // Research scope, NOT an assertion of upstream coverage or authorization.
  comick: new Set(["en", "pt-br", "pt", "es"]),
  mangaball: new Set(["en", "pt-br", "pt", "es"]),
  atsumaru: new Set(["en"]),
  kagane: new Set(["en", "pt-br", "pt", "es"]),
  onisaga: new Set(["en", "pt-br", "pt", "es"]),
  webcomics: new Set(["en", "pt", "es"]),
  webtoon: new Set(["en", "es"]),
});

// Ranked search hits are hints, never proof of work identity. Token
// containment admitted 384 "Monster" candidates, including unrelated works
// like "Monster X Monster", exhausting the Host's eight-page lookup budget.
// Admit an exact source title/alias or an explicitly named edition of that
// title. Even qualified variants are manual candidates, not auto bindings.
const EDITION_SUFFIX = /^(?:(?:hong kong|official|fan|digital) )?(?:colou?r(?:ed)?|full colou?r|perfect edition|omnibus|special edition|deluxe edition|collectors? edition|one shot|oneshot)(?: version| edition)?$/;
const lookupTitleTokens = (value) => typeof value === "string"
    ? value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
        .split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    : [];

// Detail enrichment may use an exact normalized title, but never a qualified
// edition suffix. Candidate identity still requires independent evidence.
export function exactLookupTitleMatches(requestedTitles, title) {
  const found = lookupTitleTokens(title);
  return found.length > 0 && requestedTitles.map(lookupTitleTokens).some(terms =>
    terms.length === found.length && terms.every((term, index) => term === found[index]));
}

export function lookupTitleMatches(requestedTitles, candidate) {
  const requested = requestedTitles.map(lookupTitleTokens).filter((terms) => terms.length);
  const names = [candidate?.title, ...(Array.isArray(candidate?.aliases) ? candidate.aliases : [])];
  return requested.some((terms) => names.some((name) => {
    const found = lookupTitleTokens(name);
    if (found.length < terms.length || !terms.every((term, i) => found[i] === term)) return false;
    return found.length === terms.length ||
      EDITION_SUFFIX.test(found.slice(terms.length).join(" "));
  }));
}

// Content-free rejection reason. This mirrors the exact admission predicate;
// it does not broaden matching or expose raw titles in diagnostics.
function lookupTitleRejectionKind(requestedTitles, candidate) {
  const requested = requestedTitles.map(lookupTitleTokens).filter(terms => terms.length);
  const names = [candidate?.title, ...(Array.isArray(candidate?.aliases) ? candidate.aliases : [])]
    .map(lookupTitleTokens).filter(tokens => tokens.length);
  if (!names.length) return "rejectedNoUsableTitle";
  let prefixUnqualified = false, containsNotPrefix = false, tokenOverlap = false;
  for (const terms of requested) {
    for (const found of names) {
      if (terms.some(term => found.includes(term))) tokenOverlap = true;
      for (let start = 0; start <= found.length - terms.length; start++) {
        if (!terms.every((term, index) => found[start + index] === term)) continue;
        if (start > 0) {
          containsNotPrefix = true;
        } else if (found.length > terms.length &&
            !EDITION_SUFFIX.test(found.slice(terms.length).join(" "))) {
          prefixUnqualified = true;
        }
      }
    }
  }
  if (prefixUnqualified) return "rejectedPrefixUnqualified";
  if (containsNotPrefix) return "rejectedContainsNotPrefix";
  return tokenOverlap ? "rejectedTokenOverlapOnly" : "rejectedNoTokenOverlap";
}

function requireLanguage(binding, source) {
  const facet = binding?.facetId;
  if (typeof facet !== "string" || !facet.trim()) throw new Error("MangaAll missing language");
  const language = facet.trim().toLowerCase();
  if (!SOURCE_LANGUAGES[source].has(language)) throw new Error("MangaAll unsupported language");
  return language;
}


// Only closed failure codes and trustworthy HTTP status numbers may leave
// this SCRIPT provider. The Host already translates this envelope into
// SOURCE_READ_ERROR; unstructured upstream exceptions must stay private.
const LOOKUP_FAILURE_CODES = new Set([
  "CHALLENGE_BLOCKED", "HTTP_ERROR", "INVALID_RESPONSE", "UNCLASSIFIED_ERROR",
]);

function failureOperation(source, error) {
  const operation = error?.sourceHttpOperation;
  const allowed = source === "kagane"
    ? ["SEARCH", "DETAIL", "INVENTORY", "INTEGRITY", "READER_ACCESS"]
    : source === "onisaga"
      ? ["SEARCH", "DETAIL", "INVENTORY", "CHAPTER_SELECTION", "READER_ACCESS"]
      : [];
  return allowed.includes(operation) ? { sourceHttpOperation: operation } : {};
}

const LOOKUP_FAILURE_REASONS = new Set([
  "INVALID_LAST_PAGE", "INVALID_HAS_MORE", "SEARCH_SHAPE", "MISSING_PAGINATION",
  "PAGINATION_CONFLICT", "TITLE_SHAPE", "HTTP_NOT_OK", "UNSUPPORTED_RESPONSE",
]);

function classifyLookupFailure(error) {
  const upstreamCode = error?.lookupFailureCode;
  if (LOOKUP_FAILURE_CODES.has(upstreamCode)) {
    const status = error?.lookupHttpStatus;
    const reason = LOOKUP_FAILURE_REASONS.has(error?.lookupFailureReason) ? error.lookupFailureReason : null;
    return {
      code: upstreamCode,
      status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
      ...(reason ? { reason } : {}),
    };
  }
  if (error?.challengeRequired === true) {
    const status = error?.httpStatus;
    return { code: "CHALLENGE_BLOCKED", status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null };
  }
  const message = error instanceof Error ? error.message : "";
  const statusMatch = /^(?:MangaAll HTTP |MangaFire API request failed with HTTP )([1-5][0-9]{2})$/.exec(message);
  const status = Number.isInteger(error?.httpStatus) && error.httpStatus >= 100 && error.httpStatus <= 599
    ? error.httpStatus : statusMatch ? Number(statusMatch[1]) : null;
  if (status !== null) {
    return { code: status === 403 ? "CHALLENGE_BLOCKED" : "HTTP_ERROR", status };
  }
  if (/^MangaAll invalid (?:HTTP response|HTTP status|JSON|API response|response size|source lookup response|source candidate|chapter response|chapter language|chapter ID|source pages|page failure)$/.test(message)) {
    return { code: "INVALID_RESPONSE", status: null };
  }
  return { code: "UNCLASSIFIED_ERROR", status: null };
}

function allSourcesFailed(replies) {
  const failures = replies.map((reply) => reply.error);
  const code = failures.every((entry) => entry.code === failures[0].code)
    ? failures[0].code : "UNCLASSIFIED_ERROR";
  const firstStatus = failures[0].status;
  const status = code !== "UNCLASSIFIED_ERROR" && firstStatus !== null &&
    failures.every((entry) => entry.status === firstStatus) ? firstStatus : null;
  const reason = failures.length === 1 && LOOKUP_FAILURE_REASONS.has(failures[0].reason)
    ? failures[0].reason : null;
  return {
    items: [], nextCursor: null, lookupFailureCode: code,
    ...(status === null ? {} : { lookupHttpStatus: status }),
    ...(reason ? { lookupFailureReason: reason } : {}),
  };
}

function invalidCursor() { throw new Error("MangaAll invalid cursor"); }

function lookupState(value, sourceIds) {
  if (value == null) return sourceIds.map((source) => [source, null, false, 0]);
  if (typeof value !== "string" || value.length > MAX_CURSOR_LENGTH) invalidCursor();
  let parsed;
  try { parsed = JSON.parse(value); } catch { invalidCursor(); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      parsed.v !== 1 || !parsed.remaining || typeof parsed.remaining !== "object" ||
      Array.isArray(parsed.remaining) || Object.keys(parsed).some((key) => key !== "v" && key !== "remaining")) {
    invalidCursor();
  }
  const keys = Object.keys(parsed.remaining);
  if (!keys.length || keys.some((key) => !sourceIds.includes(key))) invalidCursor();
  return sourceIds.filter((key) => keys.includes(key)).map((key) => {
    const entry = parsed.remaining[key];
    // A failed source is retried at most once, with the original cursor.
    // The explicit retry bit prevents unbounded pages for an outage.
    const structured = entry !== null && typeof entry === "object" && !Array.isArray(entry);
    const retry = structured && entry.r === 1 && Object.keys(entry).every(
      (part) => part === "r" || part === "c");
    // An offset into the *filtered current source page* allows splitting a
    // large result without discarding any source-attested aliases or IDs.
    // Re-fetching that page is bounded by the Host's eight-page lookup gate.
    const partial = structured && Object.hasOwn(entry, "o") &&
      Number.isInteger(entry.o) && entry.o >= 0 && entry.o <= MAX_PAGE_ITEMS &&
      Object.keys(entry).every((part) => part === "o" || part === "c");
    if (structured && !(retry || partial)) invalidCursor();
    if (structured && !Object.hasOwn(entry, "c")) invalidCursor();
    const cursor = structured ? entry.c : entry;
    if (cursor !== null &&
        (typeof cursor !== "string" || !cursor.length || cursor.length > MAX_SOURCE_CURSOR_LENGTH)) invalidCursor();
    if (cursor === null && !structured) invalidCursor();
    return [key, cursor, retry, partial ? entry.o : 0];
  });
}

// A future-code V1-only *deferred failure* cursor allows the Host to receive
// healthy source evidence before receiving an unavoidable SOURCE_READ_ERROR on
// the very next page. It never converts a source outage into a complete empty
// lookup and never performs an extra network request to report the failure.
// Opt-in V2 audits retain their original V1 cursor grammar for Host parity.
function deferredLookupState(value, language, sourceIds) {
  if (typeof value !== "string" || value.length > MAX_CURSOR_LENGTH) return null;
  let state;
  try { state = JSON.parse(value); } catch { return null; }
  if (!state || typeof state !== "object" || Array.isArray(state) || state.v !== 2) return null;
  if (Object.keys(state).some(key =>
        key !== "v" && key !== "remaining" && key !== "failure" && key !== "facet"
      ) || Object.keys(state).length !== 4 ||
      state.facet !== language ||
      !state.remaining || typeof state.remaining !== "object" || Array.isArray(state.remaining) ||
      !state.failure || typeof state.failure !== "object" || Array.isArray(state.failure)) invalidCursor();
  const failure = state.failure;
  if (Object.keys(failure).some(key => key !== "code" && key !== "status") ||
      !LOOKUP_FAILURE_CODES.has(failure.code) ||
      !(failure.status === null ||
        (Number.isInteger(failure.status) && failure.status >= 100 && failure.status <= 599)) ||
      (failure.status != null && failure.status >= 200 && failure.status <= 299) ||
      (failure.code === "UNCLASSIFIED_ERROR" && failure.status !== null) ||
      (failure.code === "INVALID_RESPONSE" && failure.status !== null)) invalidCursor();
  const keys = Object.keys(state.remaining);
  if (keys.some(key => !sourceIds.includes(key))) invalidCursor();
  const pending = keys.length
    ? lookupState(JSON.stringify({ v: 1, remaining: state.remaining }), sourceIds) : [];
  return {
    pending,
    failure: {
      items: [], nextCursor: null, lookupFailureCode: failure.code,
      ...(failure.status == null ? {} : { lookupHttpStatus: failure.status }),
    },
  };
}

function sourceForWork(binding, sourceIds) {
  if (!binding || typeof binding !== "object" ||
      (binding.providerId != null && binding.providerId !== PROVIDER_ID)) {
    throw new Error("MangaAll invalid work binding");
  }
  const value = binding.externalWorkId;
  if (typeof value !== "string" || value.length > 256) throw new Error("MangaAll invalid work ID");
  const index = value.indexOf(":");
  const source = value.slice(0, index);
  if (index <= 0 || !sourceIds.includes(source)) throw new Error("MangaAll unknown source");
  const localId = value.slice(index + 1);
  if (!localId || (source === "mangafire" && !FIRE_ID.test(localId))) {
    throw new Error("MangaAll invalid work ID");
  }
  return { source, localId };
}

function requireChapterId(source, id) {
  if (typeof id !== "string" || id.length > 256 || !id.startsWith(source + ":")) {
    throw new Error("MangaAll chapter source mismatch");
  }
  const localId = id.slice(source.length + 1);
  if (!localId || (source === "mangafire" && !FIRE_ID.test(localId))) {
    throw new Error("MangaAll invalid chapter ID");
  }
  return localId;
}

function sourceAdapter(adapters, source) {
  const adapter = adapters[source];
  if (!adapter || typeof adapter !== "object") throw new Error("MangaAll source unavailable");
  return adapter;
}

// Production entrypoints must reject explicitly catalog-only adapters. Research
// callers retain their inventory-only diagnostic behavior by default.
export function assertReadingReadyAdapters(adapters, enabledSources) {
  for (const source of validateSourceOrder(enabledSources)) {
    const adapter = sourceAdapter(adapters, source);
    if (adapter.readingReady !== true ||
        ["lookup", "chapters", "pages"].some(method => typeof adapter[method] !== "function")) {
      throw new Error("MangaAll incomplete reading source: " + source);
    }
  }
  return adapters;
}

export function createMangaAllReading(adapters, enabledSources = SOURCE_IDS, observe = () => {}) {
  if (!adapters || typeof adapters !== "object") throw new Error("MangaAll adapters required");
  const sourceIds = validateSourceOrder(enabledSources);
  // Optional, content-free telemetry. A diagnostic sink cannot change routing.
  const emit = async (event) => { try { await observe(Object.freeze(event)); } catch {} };

  return Object.freeze({
    async lookup(input) {
      if (!Array.isArray(input?.titles) || !input.titles.some((x) => typeof x === "string" && x.trim())) {
        throw new Error("MangaAll missing title");
      }
      const rawLanguage = input?.requestedLanguage;
      const language = rawLanguage == null ? null
        : typeof rawLanguage === "string" && rawLanguage.trim()
          ? rawLanguage.trim().toLowerCase()
          : null;
      if (rawLanguage != null && (!language ||
          !Object.values(SOURCE_LANGUAGES).some((languages) => languages.has(language)))) {
        throw new Error("MangaAll unsupported lookup language");
      }
      const deferred = input?.diagnosticsVersion === 2
        ? null : deferredLookupState(input?.cursor, language, sourceIds);
      // Every explicit facet now has a scoped continuation. Never reuse a cursor
      // from one language in another, including the old EN/PT-BR pair.
      const scopedFacet = language !== null;
      let scopedCursor = input?.cursor;
      if (!deferred && scopedCursor != null && scopedFacet) {
        let state;
        try { state = JSON.parse(scopedCursor); } catch { invalidCursor(); }
        if (typeof scopedCursor !== "string" || scopedCursor.length > MAX_CURSOR_LENGTH ||
            state?.v !== 3 || state.facet !== language ||
            Object.keys(state).length !== 3 || !Object.hasOwn(state, "remaining")) invalidCursor();
        scopedCursor = JSON.stringify({ v: 1, remaining: state.remaining });
      }
      const allPending = deferred ? deferred.pending : lookupState(scopedCursor, sourceIds);
      if (deferred && !allPending.length) return deferred.failure;
      // Source cursors are not exchangeable between language facets. Never
      // resume an English-only HID inside a Portuguese lookup; nor call a
      // source which expressly does not publish the requested language.
      if (input?.cursor != null && language &&
          allPending.some(([source]) => !SOURCE_LANGUAGES[source].has(language))) {
        invalidCursor();
      }
      const pending = language == null ? allPending
        : allPending.filter(([source]) => SOURCE_LANGUAGES[source].has(language));
      // Do not allow an upstream to prevent other independent source lookups.
      for (const [source] of allPending) {
        if (language && !SOURCE_LANGUAGES[source].has(language)) {
          await emit({ stage: "lookup", source, language, outcome: "unsupported_language" });
        }
      }
      const replies = await Promise.all(pending.map(async ([source, cursor, retried, offset]) => {
        const started = Date.now();
        await emit({ stage: "lookup", source, language, outcome: "started", resumed: cursor !== null });
        try {
          const adapter = sourceAdapter(adapters, source);
          if (typeof adapter.lookup !== "function") throw new Error("MangaAll lookup unavailable");
          const request = { ...input, cursor };
          if (source === "webcomics" && input.titleSamples === true) {
            request.observeTitleSample = async (sample, candidate) => {
              // Keep the diagnostic channel separate from the candidate result.
              // The router, not the source, computes the rejection category.
              const event = { stage: "lookup", source, language, outcome: "title_sample",
                sampleKind: sample.kind, samplePage: sample.page };
              if (sample.kind === "query") {
                event.queryTitle = sample.query;
                const variants = [];
                for (const title of sample.variants) {
                  if (variants.concat(title).join(" | ").length > 384) break;
                  variants.push(title);
                }
                event.titleVariants = variants.join(" | ") || null;
                event.variantCount = sample.variants.length;
              } else if (sample.kind === "candidate") {
                event.sampleRank = sample.rank;
                event.searchTitle = sample.searchTitle;
                event.detailTitle = sample.detailTitle;
                event.searchTitleFields = sample.searchFields;
                event.detailTitleFields = sample.detailFields;
                event.sampleDetailOutcome = sample.detailOutcome;
                event.titleMatchReason = lookupTitleMatches(input.titles, candidate)
                  ? "matched" : lookupTitleRejectionKind(input.titles, candidate);
              } else return;
              if (JSON.stringify(event).length <= 1000) await emit(event);
            };
          }
          const page = await adapter.lookup(request);
          if (page?.lookupFailureCode) {
            const failure = new Error("MangaAll source lookup failed");
            failure.lookupFailureCode = page.lookupFailureCode;
            failure.lookupHttpStatus = page.lookupHttpStatus;
            failure.lookupFailureReason = page.lookupFailureReason;
            throw failure;
          }
          if (!Array.isArray(page?.items) || page.items.length > MAX_PAGE_ITEMS ||
              (page.nextCursor != null && (typeof page.nextCursor !== "string" ||
                page.nextCursor.length === 0 || page.nextCursor.length > MAX_SOURCE_CURSOR_LENGTH))) {
            throw new Error("MangaAll invalid source lookup response");
          }
          const rejected = { rejectedDetailVerified: 0, rejectedDetailFailed: 0,
            rejectedDetailUnverified: 0, rejectedAliasPresent: 0, rejectedPrefixUnqualified: 0,
            rejectedContainsNotPrefix: 0, rejectedTokenOverlapOnly: 0,
            rejectedNoUsableTitle: 0, rejectedNoTokenOverlap: 0 };
          const items = page.items.filter((candidate) => {
            if (lookupTitleMatches(input.titles, candidate)) return true;
            if (["VERIFIED_WITH_ALIASES", "VERIFIED_NO_ALIASES"].includes(candidate?.detailOutcome)) {
              rejected.rejectedDetailVerified++;
            } else if (candidate?.detailOutcome === "DETAIL_FAILED") {
              rejected.rejectedDetailFailed++;
            } else {
              rejected.rejectedDetailUnverified++;
            }
            if (Array.isArray(candidate?.aliases) &&
                candidate.aliases.some(alias => typeof alias === "string" && alias.trim())) {
              rejected.rejectedAliasPresent++;
            }
            rejected[lookupTitleRejectionKind(input.titles, candidate)]++;
            return false;
          }).map((candidate) => {
            const id = candidate?.externalWorkId;
            if (typeof id !== "string" || !id.length) {
              throw new Error("MangaAll invalid source candidate");
            }
            if (source === "mangafire") {
              if (!FIRE_ID.test(id)) throw new Error("MangaAll invalid source candidate");
              return { ...candidate, externalWorkId: "mangafire:" + id };
            }
            if (!id.startsWith(source + ":") || !id.slice(source.length + 1)) {
              throw new Error("MangaAll invalid source candidate");
            }
            return candidate;
          });
          if (offset > items.length) throw new Error("MangaAll source page changed during continuation");
          // Count-only diagnosis. These categories describe the existing filter;
          // they neither admit additional matches nor establish editorial identity.
          const counts = { primaryExact: 0, aliasExact: 0, qualifiedMatch: 0,
            detailVerified: 0, detailFailed: 0, detailUnverified: 0, authorPresent: 0 };
          for (const item of items) {
            if (exactLookupTitleMatches(input.titles, item.title)) counts.primaryExact++;
            else if (Array.isArray(item.aliases) && item.aliases.some(alias => exactLookupTitleMatches(input.titles, alias))) counts.aliasExact++;
            else counts.qualifiedMatch++;
            if (["VERIFIED_WITH_ALIASES", "VERIFIED_NO_ALIASES"].includes(item.detailOutcome)) counts.detailVerified++;
            else if (item.detailOutcome === "DETAIL_FAILED") counts.detailFailed++;
            else counts.detailUnverified++;
            if (Array.isArray(item.authors) && item.authors.some(author => typeof author === "string" && author.trim())) counts.authorPresent++;
          }
          await emit({ stage: "lookup", source, language, outcome: "received", received: page.items.length,
            matched: items.length, filtered: page.items.length - items.length, terminal: page.nextCursor == null,
            ...counts, ...rejected, elapsedMs: Math.max(0, Date.now() - started) });
          return { source, items, nextCursor: page.nextCursor ?? null, cursor, offset };
        } catch (error) {
          const failure = classifyLookupFailure(error);
          await emit({ stage: "lookup", source, language, outcome: "failed", code: failure.code, httpStatus: failure.status,
          ...failureOperation(source, error),
            elapsedMs: Math.max(0, Date.now() - started) });
          return { source, failure: true, cursor, retried, error: failure };
        }
      }));
      const successful = replies.filter((r) => !r.failure);
      if (!successful.length) {
        // All sources may legitimately be excluded by the requested facet.
        // Do not dereference failures[0] on an empty registry intersection.
        if (!replies.length && !deferred) return { items: [], nextCursor: null };
        const prior = deferred ? [{
          error: { code: deferred.failure.lookupFailureCode, status: deferred.failure.lookupHttpStatus ?? null },
        }] : [];
        return allSourcesFailed([...prior, ...replies]);
      }
      // A source that failed both bounded attempts is not an exhaustively
      // searched empty source. Keep healthy candidates from earlier pages in
      // the Host's partial salvage path by returning an existing typed failure
      // envelope instead of a completed null cursor. No third upstream retry.
      const terminalMangaFire = (reply) =>
        (sourceIds.length > SOURCE_IDS.length || reply.source === "mangafire") &&
        (reply.error.code === "CHALLENGE_BLOCKED" || [401, 403, 404, 429].includes(reply.error.status));
      const exhausted = replies.filter((reply) => reply.failure && (reply.retried || terminalMangaFire(reply)));
      // The published code9 V1 contract returns only a closed failure here,
      // discarding other sources' successful continuation candidates. A new
      // *unpublished* code10 V1 page can instead send those valid candidates
      // first, then defer the closed failure to a zero-network terminal cursor.
      // V2 keeps its existing cursor to preserve the independent Host parser.
      if (exhausted.length && (
        input?.diagnosticsVersion === 2 ||
        !successful.some(page => page.items.length > page.offset || page.nextCursor !== null)
      )) return allSourcesFailed(exhausted);
      // If another source fails while healthy pages are still being drained,
      // preserve BOTH terminal causes conservatively. Mixed closed codes
      // become UNCLASSIFIED_ERROR; never replace an earlier 403 with success.
      const combinedFailures = [
        ...(deferred ? [{
          error: {
            code: deferred.failure.lookupFailureCode,
            status: deferred.failure.lookupHttpStatus ?? null,
          },
        }] : []),
        ...exhausted,
      ];
      const terminal = combinedFailures.length
        ? allSourcesFailed(combinedFailures) : null;
      const remaining = Object.create(null);
      const items = [];
      const seen = new Set();
      let serializedItemBytes = 0;
      // Interleave expanded-source output so a large first source cannot
      // monopolize the Host byte budget. Preserve each exact source offset.
      // Keep the legacy three-source ordering for existing package contracts.
      const states = successful.map(page => ({
        page, consumed: page.offset, published: 0, duplicates: 0, blocked: false,
      }));
      const consume = state => {
        const { page } = state;
        if (state.blocked || state.consumed >= page.items.length) return false;
        const item = page.items[state.consumed];
        if (seen.has(item.externalWorkId)) {
          state.duplicates++;
          state.consumed++;
          return true;
        }
        const encodedLength = utf8ByteLength(JSON.stringify(item)) + 1;
        if (encodedLength > MAX_LOOKUP_RESULT_BYTES) {
          throw new Error("MangaAll single source candidate exceeds Host result budget");
        }
        if (items.length >= MAX_HOST_PAGE_ITEMS ||
            serializedItemBytes + encodedLength > MAX_LOOKUP_RESULT_BYTES) {
          state.blocked = true;
          return false;
        }
        serializedItemBytes += encodedLength;
        seen.add(item.externalWorkId);
        items.push(item);
        state.published++;
        state.consumed++;
        return true;
      };
      if (sourceIds.length > SOURCE_IDS.length) {
        let advanced;
        do {
          advanced = false;
          for (const state of states) {
            if (consume(state)) advanced = true;
          }
        } while (advanced);
      } else {
        for (const state of states) {
          while (consume(state)) {}
        }
      }
      for (const { page, consumed, published, duplicates } of states) {
        await emit({ stage: "lookup", source: page.source, language, outcome: "published", published, duplicates,
          deferred: page.items.length - consumed, terminal: consumed === page.items.length && page.nextCursor === null });
        if (consumed < page.items.length) {
          remaining[page.source] = { c: page.cursor, o: consumed };
        } else if (page.nextCursor !== null) {
          remaining[page.source] = page.nextCursor;
        }
      }
      for (const failure of replies.filter((reply) => reply.failure && !reply.retried && !terminalMangaFire(reply))) {
        // Keep a failed source for one bounded retry. Do not invent "no
        // candidates" for a healthy source after another site went offline.
        remaining[failure.source] = { c: failure.cursor, r: 1 };
      }
      const nextCursor = terminal
        ? JSON.stringify({
          v: 2, remaining, facet: language,
          failure: {
            code: terminal.lookupFailureCode,
            status: terminal.lookupHttpStatus ?? null,
          },
        })
        : Object.keys(remaining).length
          ? JSON.stringify(scopedFacet ? { v: 3, facet: language, remaining } : { v: 1, remaining }) : null;
      if (nextCursor && nextCursor.length > MAX_CURSOR_LENGTH) invalidCursor();
      return { items, nextCursor };
    },
    async chapters(input) {
      const { source, localId } = sourceForWork(input?.binding, sourceIds);
      const language = requireLanguage(input.binding, source);
      const adapter = sourceAdapter(adapters, source);
      if (typeof adapter.chapters !== "function") throw new Error("MangaAll chapters unavailable");
      const request = source === "mangafire"
        ? { ...input, binding: { ...input.binding, externalWorkId: localId } }
        : input;
      const started = Date.now();
      await emit({ stage: "chapters", source, language, outcome: "started", resumed: input.cursor != null });
      try {
        const page = await adapter.chapters(request);
        if (!Array.isArray(page?.items) || page.items.length > 16000) {
          throw new Error("MangaAll invalid chapter response");
        }
        const validLanguageItems = page.items.filter((chapter) => {
          // Unknown is kept UNKNOWN, not silently assigned to the requested facet.
          const declared = chapter?.language;
          if (declared == null) return true;
          if (typeof declared !== "string") throw new Error("MangaAll invalid chapter language");
          return declared.toLowerCase() === language;
        });
        // A nonempty upstream page containing only chapters from another language
        // is a source contract failure, NOT a complete-empty snapshot. Publishing
        // the latter could erase existing canonical evidence or hide real chapters.
        if (page.items.length > 0 && validLanguageItems.length === 0) {
          throw new Error("MangaAll chapter language mismatch");
        }
        const items = validLanguageItems.map((chapter) => {
          const id = chapter?.providerChapterId;
          if (typeof id !== "string" || !id.length) throw new Error("MangaAll invalid chapter ID");
          if (source === "mangafire") {
            if (!FIRE_ID.test(id)) throw new Error("MangaAll invalid chapter ID");
            return { ...chapter, providerChapterId: "mangafire:" + id };
          }
          requireChapterId(source, id);
          return chapter;
        });
        await emit({ stage: "chapters", source, language, outcome: "received", received: page.items.length,
          published: items.length, filtered: page.items.length - items.length, terminal: page.nextCursor == null,
          elapsedMs: Math.max(0, Date.now() - started) });
        return { ...page, items };
      } catch (error) {
        const failure = classifyLookupFailure(error);
        await emit({ stage: "chapters", source, language, outcome: "failed", code: failure.code, httpStatus: failure.status,
          ...failureOperation(source, error),
          elapsedMs: Math.max(0, Date.now() - started) });
        throw error;
      }
    },
    async pages(input) {
      const { source, localId } = sourceForWork(input?.binding, sourceIds);
      const language = requireLanguage(input.binding, source);
      const chapterId = requireChapterId(source, input?.providerChapterId);
      const started = Date.now();
      await emit({ stage: "pages", source, language, outcome: "started" });
      try {
        const adapter = sourceAdapter(adapters, source);
        if (typeof adapter.pages !== "function") {
          throw new Error("MangaAll pages not available for source");
        }
        const request = source === "mangafire"
          ? { ...input, binding: { ...input.binding, externalWorkId: localId }, providerChapterId: chapterId }
          : input;
        const response = await adapter.pages(request);
        if (response?.type === "page_failure") {
          const allowedStages = source === "mangadex"
            ? MANGADEX_PAGE_FAILURE_STAGES
            : source === "mangafire" ? new Set(["STALE_CHAPTER_MAPPING"]) : new Set();
          if (!allowedStages.has(response.pageFailureStage) ||
              Object.keys(response).some(key => key !== "type" && key !== "pageFailureStage")) {
            throw new Error("MangaAll invalid page failure");
          }
          await emit({ stage: "pages", source, language, outcome: "failed", pageFailureStage: response.pageFailureStage,
            ...(source === "mangafire" ? { code: "HTTP_ERROR", httpStatus: 404 } : {}),
            elapsedMs: Math.max(0, Date.now() - started) });
          return { type: "page_failure", pageFailureStage: response.pageFailureStage };
        }
        if (response?.type !== "page_list" || !Array.isArray(response.pages) ||
            response.pages.length === 0 || response.pages.length > 5000) {
          throw new Error("MangaAll invalid source pages");
        }
        await emit({ stage: "pages", source, language, outcome: "received", received: response.pages.length,
          published: response.pages.length, elapsedMs: Math.max(0, Date.now() - started) });
        return response;
      } catch (error) {
        const failure = classifyLookupFailure(error);
        await emit({ stage: "pages", source, language, outcome: "failed", code: failure.code, httpStatus: failure.status,
          ...failureOperation(source, error),
          elapsedMs: Math.max(0, Date.now() - started) });
        throw error;
      }
    },
  });
}
