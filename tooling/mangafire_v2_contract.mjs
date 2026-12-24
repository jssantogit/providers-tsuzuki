// Offline protocol research; not imported by any shipping provider.
const BASE = "/api/v2";
const safeId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
// Upstream client DTOs disagree on the chapter ID's wire type. Preserve
// legacy opaque IDs exactly; only a lossless positive JSON integer may
// become its decimal string. Never coerce a work HID or strip leading zeros.
const chapterId = (value) => safeId(value) ? value
  : Number.isSafeInteger(value) && value > 0 ? String(value) : null;
const object = (value) => value != null && typeof value === "object" && !Array.isArray(value);
const requireValue = (condition, reason) => { if (!condition) throw new SyntaxError("MangaFire v2 " + reason); };
const languages = new Set(["en", "pt-br", "pt", "es"]);

export function v2Route(operation, { id, language, page = 1, title } = {}) {
  requireValue(["search", "detail", "inventory", "pages"].includes(operation), "OPERATION");
  if (operation !== "search") requireValue(safeId(id), "INVALID_ID");
  if (operation === "search" || operation === "inventory") {
    requireValue(languages.has(language), "INVALID_LANGUAGE");
    requireValue(Number.isInteger(page) && page >= 1 && page <= 10000, "INVALID_PAGE");
  }
  switch (operation) {
    case "search":
      requireValue(typeof title === "string" && title.trim().length > 0 && title.trim().length <= 1024, "INVALID_TITLE");
      return { path: BASE + "/titles", query: { keyword: title.trim(), "languages[]": language, page, limit: 20 } };
    case "detail":
      return { path: BASE + "/titles/" + encodeURIComponent(id), query: {} };
    case "inventory":
      return { path: BASE + "/titles/" + encodeURIComponent(id) + "/chapters",
        query: { language, order: "asc", page, limit: 200, with_total: 1 } };
    case "pages":
      return { path: BASE + "/chapters/" + encodeURIComponent(id), query: {} };
  }
}

function titleRecord(row) {
  requireValue(object(row) && safeId(row.id) && typeof row.title === "string" && row.title.trim(), "TITLE_SHAPE");
  requireValue(row.hid == null || row.hid === row.id, "TITLE_ID_CONFLICT");
  const aliases = row.alt_titles;
  requireValue(aliases == null || (Array.isArray(aliases) && aliases.every(s => typeof s === "string")), "ALIASES");
  return { ...row, hid: row.id, ...(aliases == null ? {} : { altTitles: aliases }) };
}

function pagination(meta, page) {
  requireValue(object(meta), "MISSING_PAGINATION");
  // Live search pages publish has_more and omit last_page. Chapter lists still
  // send last_page, and those responses keep the strict agreement checks.
  if (meta.last_page == null) {
    requireValue(typeof meta.has_more === "boolean", "INVALID_HAS_MORE");
    return { lastPage: meta.has_more ? page + 1 : page, hasNext: meta.has_more };
  }
  requireValue(Number.isInteger(meta.last_page) && meta.last_page >= page && meta.last_page <= 10000, "INVALID_LAST_PAGE");
  requireValue(typeof meta.has_more === "boolean" && meta.has_more === (page < meta.last_page), "PAGINATION_CONFLICT");
  return { lastPage: meta.last_page, hasNext: meta.has_more };
}

// Accept only already-decoded, authorized response bodies. No network, signing,
// decryption, challenge handling or retry is implemented by this research module.
export function normalizeV2(operation, response, { id, page = 1, language } = {}) {
  requireValue(object(response) && response.statusCode === 200, "HTTP_NOT_OK");
  requireValue(response.encrypted !== true && object(response.body), "UNSUPPORTED_RESPONSE");
  const { data, meta } = response.body;
  if (operation === "search") {
    requireValue(Array.isArray(data) && data.length <= 20, "SEARCH_SHAPE");
    return { items: data.map(titleRecord), meta: pagination(meta, page) };
  }
  if (operation === "detail") {
    const row = titleRecord(data);
    requireValue(row.hid === id, "DETAIL_ID_CONFLICT");
    return { data: row };
  }
  if (operation === "inventory") {
    requireValue(Array.isArray(data) && data.length <= 200 && languages.has(language), "INVENTORY_SHAPE");
    const seen = new Set();
    const items = data.map(row => {
      const normalizedId = chapterId(row?.id);
      requireValue(object(row) && normalizedId != null && typeof row.number === "number" &&
        Number.isFinite(row.number) && row.number >= 0, "CHAPTER_SHAPE");
      requireValue(!seen.has(normalizedId), "DUPLICATE_CHAPTER_ID");
      seen.add(normalizedId);
      requireValue(row.language == null || row.language === language, "CHAPTER_LANGUAGE_CONFLICT");
      const claims = [row.titleHid, row.workHid, row.mangaHid, row.title?.hid, row.work?.hid, row.manga?.hid];
      requireValue(claims.every(claim => claim == null || claim === id), "CHAPTER_WORK_CONFLICT");
      requireValue(row.created_at == null || (Number.isSafeInteger(row.created_at) && row.created_at >= 0), "CHAPTER_DATE");
      requireValue(row.createdAt == null || row.createdAt === row.created_at, "CHAPTER_DATE_CONFLICT");
      return { ...row, id: normalizedId, ...(row.created_at == null ? {} : { createdAt: row.created_at }) };
    });
    return { items, meta: pagination(meta, page) };
  }
  if (operation === "pages") {
    requireValue(object(data) && object(data.pages) && Array.isArray(data.pages.items), "PAGES_SHAPE");
    requireValue(data.id == null || chapterId(data.id) === id, "PAGE_ID_CONFLICT");
    requireValue(language == null || data.language == null || data.language === language, "PAGE_LANGUAGE_CONFLICT");
    const rows = data.pages.items;
    requireValue(rows.length > 0 && rows.length <= 5000 &&
      rows.every(row => object(row) && typeof row.url === "string" && row.url.startsWith("https://")), "PAGE_ITEMS");
    requireValue(new Set(rows.map(row => row.url)).size === rows.length, "DUPLICATE_PAGE");
    return { data: { ...data, ...(data.id == null ? {} : { id: chapterId(data.id) }), pages: rows } };
  }
  throw new Error("OPERATION");
}
