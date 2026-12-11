// Boundary for independently reviewed, authorized catalog transports.
// Normalized input is NOT a claim about any upstream API DTO. Page delivery
// requires an explicit transport and its separately reviewed origin allowlist.
import { safeText, sourceId, chapterNumber } from "./mangadot/modules/http.js";

const LANGUAGES = Object.freeze({
  atsumaru: ["en"],
  kagane: ["en", "pt-br", "pt", "es"],
  onisaga: ["en", "pt-br", "pt", "es"],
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
export function createExperimentalCatalogAdapter(source, transport, { imageOrigins = [] } = {}) {
  if (!Object.hasOwn(LANGUAGES, source) || typeof transport?.lookup !== "function" ||
      typeof transport?.chapters !== "function") throw Error("MangaAll invalid experimental transport");
  // A normalized transport may advertise a complete reading path only when
  // it can resolve pages and has an explicit reviewed origin policy.
  const origins = new Set(imageOrigins);
  if (!Array.isArray(imageOrigins) || imageOrigins.some(origin =>
    typeof origin !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(origin))) {
    throw Error("MangaAll invalid image origin policy");
  }
  const readable = typeof transport.pages === "function" && origins.size > 0;
  function imageUrl(value) {
    if (typeof value !== "string" || value.length > 2048 ||
        /[\\\x00-\x20\x7f]/u.test(value) || /%(?:2e|2f|5c)/i.test(value)) {
      throw Error("MangaAll untrusted image origin");
    }
    const match = /^(https:\/\/[a-z0-9.-]+)(\/[^?#]*)(?:\?[^#]*)?$/u.exec(value);
    if (!match || !origins.has(match[1]) ||
        match[2].split("/").some(segment => segment === "." || segment === "..")) {
      throw Error("MangaAll untrusted image origin");
    }
    return value;
  }
  return Object.freeze({
    readingReady: readable,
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
        return { providerChapterId: source + ":" + (readable ? workId + ":" + id : id), rawLabel: label, rawNumber: number,
          title: safeText(row.title, 512) || null, language,
          scanlationGroup: safeText(row.group, 160) || null };
      });
      return { items, nextCursor };
    },
    async pages(input) {
      if (!readable) throw Error("MangaAll experimental Reader delivery not authorized");
      const workId = sourceId(source, input?.binding?.externalWorkId);
      const language = languageFor(source, input.binding.facetId);
      const prefix = source + ":" + workId + ":";
      if (typeof input.providerChapterId !== "string" || !input.providerChapterId.startsWith(prefix)) {
        throw Error("MangaAll chapter source mismatch");
      }
      const chapterId = localId(input.providerChapterId.slice(prefix.length));
      const result = await transport.pages({ workId, chapterId, language });
      if (result?.workId !== workId || result.chapterId !== chapterId ||
          result.language !== language || result.available !== true ||
          !Array.isArray(result.pages) || !result.pages.length || result.pages.length > 5000) {
        throw Error("MangaAll invalid API response");
      }
      const seen = new Set();
      const pages = result.pages.map((row, index) => {
        if (row?.index !== index) throw Error("MangaAll invalid page metadata");
        const url = imageUrl(row.url);
        if (seen.has(url)) throw Error("MangaAll invalid page metadata");
        seen.add(url);
        // Signed query strings, when returned by the authorized transport,
        // are passed unchanged. No tokens or URLs enter telemetry.
        return { url };
      });
      let bytes = 0;
      for (const point of JSON.stringify(pages)) {
        const n = point.codePointAt(0);
        bytes += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
      }
      if (bytes > 40 * 1024) throw Error("MangaAll invalid response size");
      return { type: "page_list", pages };
    },
  });
}
