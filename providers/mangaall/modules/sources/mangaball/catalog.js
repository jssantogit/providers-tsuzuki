import { safeText, sourceId, chapterNumber, dateMillis } from "../mangadot/modules/http.js";

const FACETS = new Set(["en", "pt-br", "pt", "es"]);
function facetLang(input) {
  const language = input?.binding?.facetId;
  if (!FACETS.has(language)) throw Error("MangaAll unsupported language");
  return language;
}

const source = "mangaball";
function cursorPage(cursor) {
  if (cursor === null || cursor === undefined) return 1;
  if (!/^[1-9][0-9]{0,2}$/.test(String(cursor))) throw new Error("MangaAll invalid cursor");
  const page = Number(cursor);
  if (page > 32) throw new Error("MangaAll invalid cursor");
  return page;
}
function cleanId(value) {
  const id = typeof value === "number" ? String(value) : value;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
  return id;
}
// Explicitly injected, approved transport only. No default HTTP access.
export function createMangaBallAdapter(api) {
  if (typeof api !== "function") throw Error("MangaBall approved transport required");
  async function lookup(input) {
  const title = safeText(input?.titles?.[0]);
  if (!title) throw new Error("MangaAll missing lookup title");
  if (!FACETS.has(input?.requestedLanguage)) throw Error("MangaAll unsupported language");
  const page = cursorPage(input?.cursor);
  const data = await api("GET", "/api/v1/title/search-advanced", [
    ["keyword", title], ["page", page], ["limit", 24],
    ["tag_mode", "AND"], ["adult_mode", "no_18"],
  ]);
  // MangaBall has used both page/total_pages (older DTO) and
  // current_page/last_page (documented live responses). The first empty
  // search page can legitimately have last_page=0; do not treat it as a
  // network failure or synthesize extra pages.
  const paging = data?.pagination;
  const current = paging?.current_page ?? paging?.page;
  const last = paging?.last_page ?? paging?.total_pages;
  if ((data?.code != null && data.code !== 200) ||
      !Array.isArray(data?.data) || !paging ||
      !Number.isInteger(current) || !Number.isInteger(last) ||
      current !== page || last < 0 || last > 32 ||
      data.data.length > 24 ||
      (page < last && data.data.length === 0)) {
    throw new Error("MangaAll invalid API response");
  }
  const seen = new Set(), items = [];
  for (const work of data.data) {
    const id = cleanId(work?.id), name = safeText(work?.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    items.push({
      externalWorkId: source + ":" + id,
      title: name, aliases: [], url: "https://mangaball.com/title-detail/" + id, language: null,
    });
  }
  // Search results normally omit aliases even though title detail exposes
  // alternateName. Enrich only a few candidates when there is no direct exact
  // match, preserving the Host's strict unique title/alias binding rule.
  const key = title.replace(/\s+/g, " ").toLowerCase();
  const directlyMatched = items.some(item =>
    item.title.replace(/\s+/g, " ").toLowerCase() === key);
  if (!directlyMatched) {
    for (const candidate of items.slice(0, 3)) {
      const id = candidate.externalWorkId.slice(source.length + 1);
      try {
        const detail = await api("GET", "/api/v1/title/detail/" + id);
        const record = detail?.data;
        if ((detail.code != null && detail.code !== 200) ||
            !record || String(record.id) !== id || !Array.isArray(record.alternateName)) continue;
        const seenAliases = new Set([candidate.title.toLowerCase()]);
        for (const raw of record.alternateName) {
          const alias = safeText(raw);
          if (!alias || seenAliases.has(alias.toLowerCase())) continue;
          seenAliases.add(alias.toLowerCase());
          candidate.aliases.push(alias);
          if (candidate.aliases.length >= 32) break;
        }
      } catch (error) {
        // Do not hide an access refusal or retry through another domain.
        throw error;
      }
    }
  }
  const nextCursor = page < last ? String(page + 1) : null;
  return { items, nextCursor };
}
async function chapters(input) {
  const workId = sourceId(source, input?.binding?.externalWorkId);
  const lang = facetLang(input);
  if (input?.cursor != null) throw Error("MangaAll invalid cursor");
  const data = await api("POST", "/api/v1/chapter/chapter-listing-by-title-id", [], { title_id: workId });
  // The API has two documented response schemas. Older feeds return flat
  // data: ChapterDto[]; grouped feeds return ALL_CHAPTERS with independent
  // translations. Never collapse translations solely by chapter number.
  const grouped = Array.isArray(data?.ALL_CHAPTERS);
  const rows = grouped ? data.ALL_CHAPTERS : data?.data;
  if ((data?.code != null && data.code !== 200) ||
      !Array.isArray(rows) || rows.length > 16000) {
    throw new Error("MangaAll invalid API response");
  }
  const items = [], seen = new Set();
  function add(row, parent = null) {
    const id = cleanId(row?.id);
    const language = row?.language ?? row?.lang;
    const numeric = parent
      ? parent.number_float ?? parent.number
      : row?.number;
    // Group chapter numbers may be formatted as "Ch. 12".
    const raw = typeof numeric === "string"
      ? numeric.replace(/^ch\.\s*/i, "").trim() : numeric;
    const number = chapterNumber(raw);
    if (typeof language !== "string") throw Error("MangaAll invalid chapter language");
    if (language.toLowerCase() !== lang) return;
    if (!id || seen.has(id)) throw Error("MangaAll invalid chapter identity");
    if (items.length >= 16000) throw Error("MangaAll invalid API response");
    const title = safeText(row?.name ?? parent?.title, 3900) || null;
    const volume = chapterNumber(parent?.volume ?? row?.volume);
    const validVolume = volume !== null && Number.isInteger(volume) ? volume : null;
    let label = (validVolume && validVolume > 0 ? "Vol. " + validVolume + " " : "") + (number === null ? "Unnumbered source entry" : "Ch. " + number);
    if (title) label += " " + title;
    seen.add(id);
    items.push({
      providerChapterId: source + ":" + id, rawLabel: label, rawNumber: number,
      ...(validVolume ? { volume: validVolume } : {}),
      title, language: lang, scanlationGroup: safeText(row?.group?.name) || null,
      releaseDateMillis: dateMillis(row?.created_at ?? parent?.created_at),
    });
  }
  for (const row of rows) {
    if (grouped) {
      if (!Array.isArray(row?.translations) || row.translations.length > 64) {
        throw new Error("MangaAll invalid API response");
      }
      for (const translation of row.translations) add(translation, row);
    } else {
      add(row);
    }
  }
  return { items, nextCursor: null };
}

// Reader delivery is deliberately ungranted: no page or CDN request before
// permission and exact membership / language checks have been reviewed.
async function pages() { throw Error("MangaBall Reader not authorized"); }
return Object.freeze({ lookup, chapters, pages });
}
