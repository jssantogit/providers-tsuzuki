import { enrichMangaDotLookupCandidates } from "./creator-evidence.js";
import { makeClient, safeText, sourceId, chapterNumber, dateMillis, facetLang, trustedImageUrl, MANGAALL_USER_AGENT } from "./http.js";

const source = "mangadot";
const api = makeClient("https://mangadot.net", [
  "/api/search", /^\/api\/manga\/[1-9][0-9]{0,15}\/chapters\/list$/,
  /^\/api\/(?:uploads|chapters)\/[1-9][0-9]{0,15}\/images$/,
]);
function cleanId(v) {
  if (typeof v === "number" && Number.isSafeInteger(v) && v > 0) return String(v);
  if (typeof v === "string" && /^[1-9][0-9]{0,15}$/.test(v)) return v;
  return null;
}
function pageNumber(cursor) {
  if (cursor === undefined || cursor === null) return 1;
  if (!/^[1-9][0-9]{0,2}$/.test(String(cursor))) throw new Error("MangaAll invalid cursor");
  const n = Number(cursor);
  // Bound adapter continuation independently of the Host's per-call budget.
  // The reported upstream total is not itself a request budget.
  if (n > 32) throw new Error("MangaAll bounded source search exhausted");
  return n;
}
export async function lookup(input) {
  const title = safeText(input?.titles?.[0]);
  if (!title) throw new Error("MangaAll missing lookup title");
  const page = pageNumber(input?.cursor);
  const data = await api("GET", "/api/search", [
    ["search", title], ["page", page], ["limit", 56],
  ]);
  const rows = data.manga_list ?? data.results;
  // The MangaDot pagination DTO permits either total_pages/current_page or
  // next_cursor. A missing pagination block denotes one page, not an error.
  const pages = data.pagination ?? null;
  const current = pages?.current_page ?? pages?.currentPage ?? pages?.page ?? null;
  const total = pages?.total_pages ?? pages?.totalPages ?? pages?.last_page ?? null;
  const cursor = pages?.next_cursor ?? pages?.nextCursor ?? pages?.cursor ?? null;
  const hasNext = total != null
    ? page < total
    : typeof cursor === "string" && cursor.length > 0;
  if (!Array.isArray(rows) || rows.length > 56 ||
      (current != null && (!Number.isInteger(current) || current !== page)) ||
      (total != null && (!Number.isInteger(total) || total < 0 || total > 4096)) ||
      (cursor != null && typeof cursor !== "string") ||
      (hasNext && rows.length === 0)) {
    throw new Error("MangaAll invalid API response");
  }
  const seen = new Set(), items = [];
  for (const row of rows) {
    const id = cleanId(row?.manga_id ?? row?.id);
    const title = safeText(row?.title);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    items.push({
      externalWorkId: source + ":" + id,
      title, aliases: [], url: "https://mangadot.net/manga/" + id, language: null,
    });
  }
  if (input?.editorialEvidenceVersion === 1) {
    // Read only this source's own public work-detail markup. Bibliographic
    // crosswalk decisions remain in the application; no external lookup.
    await enrichMangaDotLookupCandidates(items, title, globalThis.tsuzuki, false);
  }
  return { items, nextCursor: hasNext ? String(page + 1) : null };
}
// MangaDot publishes chapter_number separately from chapter_title. The exact
// observed uploader tag (1r0n) is metadata, not chapter numbering. Remove
// a repeated number only when it exactly agrees with the structured number;
// preserve the original title and all contradictory/semantic labels.
function mangaDotChapterLabel(number,title){
  const raw="Ch. "+number+(title?" "+title:"");
  if(!title||!Number.isInteger(number))return raw;
  if(number>0&&/^\(1r0n\)$/i.test(title))return "Ch. "+number;
  const repeated=/^(\d{1,6})\.\s+(.+)$/u.exec(title);
  if(!repeated){
    // Native chapter_number and chapter_title are separate fields. Preserve
    // a title that begins with quotes, non-Latin letters, question marks,
    // or a numeric phrase; never reinterpret a second explicit ordinal.
    if(number<=0||/\b(?:part|pt|volume|vol|season|extra|special|prologue|epilogue|one.?shot|bonus|omake|interlude|side\s+story|notice|announcement|preview|chapter|ch|episode|ep|parte|tomo|temporada|capitulo)\b/i.test(title)||
       /\[deleted\]/i.test(title))return raw;
    if(/^\d+(?::\d+)?\s+\p{L}/u.test(title))return "Ch. "+number+" - “"+title+"”";
    if(/^["“][^"”]+["”]/u.test(title)||/^\?+(?:\s+\?+)*$/.test(title)||
       (/^[^\x00-\x7f]/u.test(title)&&/^\p{L}/u.test(title)&&!/\p{N}/u.test(title))){
      return "Ch. "+number+" - "+title;
    }
    return raw;
  }
  if(Number(repeated[1])!==number)return raw;
  const name=repeated[2].trim();
  if(number===0&&/^prologue$/i.test(name))return "Ch. 0 - Prologue";
  if(number<=0||!/^\p{L}/u.test(name)||
    /^(?:part|pt|volume|vol|season|extra|special|prologue|epilogue|one.?shot|bonus|omake|interlude|side\s+story|notice|announcement|preview)\b/i.test(name)||
    /\b(?:chapter|ch|episode|ep|part|pt|volume|vol|season)\.?\s*#?\d/i.test(name)||
    /\[deleted\]/i.test(name))return raw;
  return "Ch. "+number+" - "+name;
}
export async function chapters(input) {
  const id = sourceId(source, input?.binding?.externalWorkId);
  if (!cleanId(id)) throw new Error("MangaAll invalid work ID");
  const lang = facetLang(input);
  const rows = await api("GET", "/api/manga/" + id + "/chapters/list", [["lang", lang]]);
  if (!Array.isArray(rows) || rows.length > 16000) throw new Error("MangaAll invalid API response");
  const items = [], seen = new Set();
  let rejectedFacetEvidence = false;
  for (const row of rows) {
    const chapterId = cleanId(row?.id);
    const number = chapterNumber(row?.chapter_number);
    // MangaDot's language is optional. Preserve unknown languages as unknown
    // rather than assigning a requested facet's language to the chapter.
    const rawLanguage = row?.language;
    if (rawLanguage != null && typeof rawLanguage !== "string") {
      rejectedFacetEvidence = true;
      continue;
    }
    const chapterLanguage = rawLanguage == null ? null : rawLanguage.toLowerCase();
    if (chapterLanguage != null && chapterLanguage !== lang) {
      rejectedFacetEvidence = true;
      continue;
    }
    if (!chapterId || number === null || seen.has(chapterId)) continue;
    const title = safeText(row.chapter_title, 3900) || null;
    const groups = Array.isArray(row.groups) ? row.groups : [];
    const scanlationGroup = safeText(groups[0]?.name) ||
      safeText(row.group_name) || safeText(row.scanlator_name) || null;
    seen.add(chapterId);
    items.push({
      providerChapterId: source + ":" + (row.source == null || row.source === "user" ? "uploads" : "chapters") + ":" + chapterId,
      rawLabel: mangaDotChapterLabel(number,title),
      rawNumber: number, title, language: chapterLanguage,
      scanlationGroup, releaseDateMillis: dateMillis(row.date_added),
    });
  }
  // A nonempty endpoint that returns ONLY foreign or invalid language
  // evidence has not established a complete-empty requested facet. Keep
  // the Host's source state INCONCLUSIVE instead of manufacturing EMPTY.
  if (rows.length > 0 && items.length === 0 && rejectedFacetEvidence) {
    throw new Error("MangaAll chapter language mismatch");
  }
  return { items, nextCursor: null };
}

// Distinguish user uploads from title chapters in the stable source-scoped ID.
// No source URL, path or dynamic origin from input is used to build the endpoint.
export async function pages(input) {
  const workId = sourceId(source, input?.binding?.externalWorkId);
  if (!cleanId(workId)) throw new Error("MangaAll invalid work ID");
  const chapterKey = input?.providerChapterId;
  const match = typeof chapterKey === "string"
    ? /^mangadot:(uploads|chapters):([1-9][0-9]{0,15})$/.exec(chapterKey) : null;
  if (!match) throw new Error("MangaAll invalid chapter ID");
  const kind = match[1], id = match[2];
  const lang = facetLang(input);
  const response = await api("GET", "/api/" + kind + "/" + id + "/images");
  // A manifest sometimes declares its own chapter identity. A conflicting
  // response must not be trusted even if its request URL used the right ID.
  const declaredChapterId = response?.chapter?.id ?? response?.chapter_id ?? null;
  if (declaredChapterId != null && cleanId(declaredChapterId) !== id) {
    throw new Error("MangaAll chapter mismatch");
  }
  // The image DTO may contain only { chapter, images }. Never trust a
  // chapter ID alone: confirm membership in this exact work's chapter list.
  // An explicit foreign manga ID is always rejected, not reinterpreted.
  if (response?.manga != null && String(response.manga.id) !== workId) {
    throw new Error("MangaAll work mismatch");
  }
  const declaredLanguage = response?.chapter?.language ?? response?.language ?? null;
  if (declaredLanguage != null && (typeof declaredLanguage !== "string" ||
      declaredLanguage.toLowerCase() !== lang)) {
    throw new Error("MangaAll chapter language mismatch");
  }
  // A correct manga ID alone is not proof of translation. If the image DTO
  // omits language, require membership in the exact language chapter list.
  if (response?.manga == null || declaredLanguage == null) {
    const chapters = await api("GET", "/api/manga/" + workId + "/chapters/list", [["lang", lang]]);
    if (!Array.isArray(chapters) || chapters.length > 16000 ||
        !chapters.some((row) => cleanId(row?.id) === id &&
          (row?.source == null || row.source === "user" ? "uploads" : "chapters") === kind &&
          typeof row?.language === "string" && row.language.toLowerCase() === lang)) {
      throw new Error("MangaAll work mismatch");
    }
  }
  if (!Array.isArray(response.images) || response.images.length === 0 ||
      response.images.length > 5000) throw new Error("MangaAll invalid page metadata");
  const referer = "https://mangadot.net/chapter/" + id +
    (kind === "uploads" ? "?source=user" : "");
  return {
    type: "page_list",
    pages: response.images.map((item) => ({
      url: trustedImageUrl(item?.url, "https://mangadot.net"),
      headers: {
        Referer: referer,
        Origin: "https://mangadot.net",
        "User-Agent": MANGAALL_USER_AGENT,
      },
    })),
  };
}
