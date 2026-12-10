// Boundary for independently reviewed, authorized catalog transports.
// Normalized input is NOT a claim about any upstream API DTO. No live origins,
// credentials, reader images, or access-control circumvention are wired here.
import { safeText, sourceId, chapterNumber } from "./mangadot/modules/http.js";

const LANGUAGES = Object.freeze({
  atsumaru: ["en"],
  kagane: ["en", "pt-br", "pt", "es"],
  onisaga: ["en", "pt-br", "es"],
});
const ID = /^[A-Za-z0-9_-]{1,128}$/;
function localId(raw) {
  if (typeof raw !== "string" || !ID.test(raw)) throw Error("MangaAll invalid API response");
  return raw;
}
function languageFor(source, value) {
  if (!LANGUAGES[source].includes(value)) throw Error("MangaAll unsupported language");
  return value;
}
function cursorFor(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(value)) throw Error("MangaAll invalid cursor");
  return value;
}
function validatedPage(page) {
  if (!Array.isArray(page?.items) || page.items.length > 200 || !Object.hasOwn(page, "nextCursor"))
    throw Error("MangaAll invalid API response");
  const nextCursor = cursorFor(page.nextCursor);
  if (nextCursor !== null && page.items.length === 0) throw Error("MangaAll invalid API response");
  return nextCursor;
}
function unique(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(value => safeText(value, 160)).filter(Boolean))].slice(0, 20);
}
// Do not truncate an author list into misleading positive/negative identity evidence.
// Host accepts at most eight names of 128 characters.
function hostAuthors(values) {
  if (!Array.isArray(values)) return [];
  const names = [...new Set(values.map(value => typeof value === "string" ? value.trim() : ""))];
  return names.length <= 8 && names.every(name => name.length > 0 && name.length <= 128) ? names : [];
}
export function createExperimentalCatalogAdapter(source, transport) {
  if (!Object.hasOwn(LANGUAGES, source) || typeof transport?.lookup !== "function" ||
      typeof transport?.chapters !== "function") throw Error("MangaAll invalid experimental transport");
  return Object.freeze({
    async lookup(input) {
      const language = languageFor(source, input?.requestedLanguage);
      const titles = unique(input?.titles);
      if (!titles.length) throw Error("MangaAll missing lookup title");
      const page = await transport.lookup({ titles, language, cursor: cursorFor(input.cursor) });
      const nextCursor = validatedPage(page), seen = new Set();
      const items = page.items.map(row => {
        const id = localId(row?.id), title = safeText(row.title, 160);
        if (!title || seen.has(id)) throw Error("MangaAll invalid API response");
        seen.add(id);
        // The requested facet is not automatically an attested release language.
        if (row.language != null && row.language !== language) throw Error("MangaAll invalid API response");
        return { externalWorkId: source + ":" + id, title, aliases: unique(row.aliases),
          authors: hostAuthors(row.authors), language: row.language ?? null };
      });
      return { items, nextCursor };
    },
    async chapters(input) {
      const workId = sourceId(source, input?.binding?.externalWorkId);
      const language = languageFor(source, input.binding.facetId);
      const page = await transport.chapters({ workId, language, cursor: cursorFor(input.cursor) });
      const nextCursor = validatedPage(page), seen = new Set();
      const items = page.items.map(row => {
        const id = localId(row?.id);
        if (row.workId !== workId || row.language !== language || seen.has(id) || row.available !== true)
          throw Error("MangaAll invalid API response");
        seen.add(id);
        const number = chapterNumber(row.number);
        const label = safeText(row.label, 512) || (number == null ? "Unnumbered source entry" : "Ch. " + number);
        return { providerChapterId: source + ":" + id, rawLabel: label, rawNumber: number,
          title: safeText(row.title, 512) || null, language,
          scanlationGroup: safeText(row.group, 160) || null };
      });
      return { items, nextCursor };
    },
    async pages() { throw Error("MangaAll experimental Reader delivery not authorized"); },
  });
}
