// Public catalog search only; documented by comick.dev/docs and docs/library.
// No credentials, browser state, mirrors, chapter/page calls or production grants.
// The transport is intentionally separate from the speculative legacy DTO adapter.
const ORIGIN = "https://api.comick.dev";
const PATH = "/v1.0/search";
const MAX_BYTES = 256 * 1024;
const MAX_LIMIT = 10;
const LANGS = new Set(["en", "pt-br", "pt", "es"]);

function failure(status) {
  const error = new Error("MangaAll HTTP " + status);
  error.httpStatus = status;
  return error;
}

export function createComickPublicSearch(request = (...args) => globalThis.tsuzuki.http.request(...args)) {
  if (typeof request !== "function") throw Error("Comick catalog transport required");
  return async function search(title, limit = MAX_LIMIT) {
    if (typeof title !== "string" || title.trim().length < 2 || title.trim().length > 100 ||
        /[\x00-\x1f\x7f]/u.test(title) || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw Error("MangaAll invalid API request");
    }
    const url = ORIGIN + PATH + "?q=" + encodeURIComponent(title.trim()) + "&limit=" + limit + "&media_type=manga";
    const headers = JSON.stringify({
      Accept: "application/json",
      "User-Agent": "Tsuzuki-MangaAll/0.1 (+https://github.com/jssantogit/providers-tsuzuki)",
    });
    let envelope;
    try {
      envelope = JSON.parse(await request("GET", url, headers, undefined));
    } catch (error) {
      if (error instanceof SyntaxError) throw Error("MangaAll invalid HTTP response");
      throw error;
    }
    if (!Number.isInteger(envelope?.statusCode) || envelope.statusCode < 100 || envelope.statusCode > 599) {
      throw Error("MangaAll invalid HTTP response");
    }
    if (envelope.statusCode < 200 || envelope.statusCode >= 300) throw failure(envelope.statusCode);
    if (typeof envelope.body !== "string" || envelope.body.length > MAX_BYTES) throw Error("MangaAll invalid response size");
    let bytes = 0;
    for (const point of envelope.body) {
      const n = point.codePointAt(0);
      bytes += n <= 0x7f ? 1 : n <= 0x7ff ? 2 : n <= 0xffff ? 3 : 4;
      if (bytes > MAX_BYTES) throw Error("MangaAll invalid response size");
    }
    let payload;
    try { payload = JSON.parse(envelope.body); } catch { throw Error("MangaAll invalid JSON"); }
    // No inference about the deployed DTO: return a research observation, not
    // a verified title, complete lookup or chapter inventory.
    if (payload === null || typeof payload !== "object") throw Error("MangaAll invalid API response");
    return payload;
  };
}

// The array form below is a strict candidate DTO, not a claim of live schema
// compatibility. Never treat rank or a missing language as identity evidence.
export function parseComickSearchObservation(payload, limit = MAX_LIMIT) {
  if (!Array.isArray(payload) || payload.length > limit) throw Error("MangaAll invalid API response");
  const ids = new Set();
  const items = payload.map(row => {
    if (typeof row?.hid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(row.hid) ||
        typeof row.title !== "string" || !row.title.trim() || row.title.length > 1024 ||
        ids.has(row.hid) || (row.media_type != null && row.media_type !== "manga")) {
      throw Error("MangaAll invalid API response");
    }
    ids.add(row.hid);
    return { externalWorkId: "comick:" + row.hid, title: row.title.trim(), language: null };
  });
  return Object.freeze({ items, bounded: items.length === limit, verified: false, readerEligible: false });
}

export function createComickPublicSearchResearch(request) {
  const search = createComickPublicSearch(request);
  return Object.freeze({
    async observe(input) {
      if (!LANGS.has(input?.requestedLanguage) || input.cursor != null ||
          !Array.isArray(input.titles) || typeof input.titles[0] !== "string") throw Error("MangaAll invalid API request");
      return parseComickSearchObservation(await search(input.titles[0]));
    },
  });
}
