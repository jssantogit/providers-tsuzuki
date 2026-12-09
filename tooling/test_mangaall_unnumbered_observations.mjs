import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2]);
const dexPath = path.join(root, "modules/sources/mangadex/modules/mangadex.js");
const bridgePath = path.join(root, "modules/sources/mangadot/future-native-bridge.js");
const dex = await import(pathToFileURL(dexPath).href);
const bridge = await import(pathToFileURL(bridgePath).href);

const mangaId = "11111111-2222-4333-8444-555555555555";
const chapterId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const authorId = "33333333-3333-4333-8333-333333333333";
let requestedLanguage = "pt";
const requests = [];
const manga = {
  id: mangaId,
  type: "manga",
  attributes: { title: { en: "Spirit Fingers" }, altTitles: [] },
};
const detail = {
  ...manga,
  relationships: [{ type: "author", id: authorId, attributes: { name: "Han Kyoung Chal" } }],
};
const chapter = {
  id: chapterId,
  type: "chapter",
  attributes: {
    chapter: null,
    title: "Prologue",
    translatedLanguage: "pt",
    externalUrl: null,
  },
  relationships: [{ type: "manga", id: mangaId }],
};
function reply(body) {
  return JSON.stringify({ statusCode: 200, body: JSON.stringify(body) });
}
globalThis.tsuzuki = {
  http: {
    async request(method, url) {
      assert.equal(method, "GET");
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://api.mangadex.org");
      requests.push(parsed);
      if (parsed.pathname === "/manga") {
        return reply({ result: "ok", data: [manga], total: 1, offset: 0, limit: 25 });
      }
      if (parsed.pathname === "/manga/" + mangaId) {
        return reply({ result: "ok", data: detail });
      }
      if (parsed.pathname === "/chapter") {
        const language = parsed.searchParams.get("translatedLanguage[]");
        assert.equal(language, requestedLanguage);
        return reply({ result: "ok", data: [chapter], total: 1, offset: 0, limit: 100 });
      }
      throw new Error("Unexpected MangaDex request: " + parsed.pathname);
    },
  },
};

const candidate = await dex.lookup({
  titles: ["Spirit Fingers"],
  requestedLanguage,
  editorialEvidenceVersion: 1,
  coverageEvidenceVersion: 1,
});
assert.equal(candidate.items.length, 1);
assert.equal(candidate.items[0].detailOutcome, "VERIFIED_NO_ALIASES");
assert.equal(candidate.items[0].coverageOutcome, "OBSERVED");
assert.equal(candidate.items[0].coverageObservedCount, 1);
assert.equal(candidate.items[0].coverageMinMilli, null);
assert.equal(candidate.items[0].coverageMaxMilli, null);
assert.equal(candidate.items[0].coverageHasMore, false);

const inventory = await dex.chapters({
  binding: { externalWorkId: "mangadex:" + mangaId, facetId: requestedLanguage },
});
assert.equal(inventory.items.length, 1);
assert.deepEqual(inventory.items[0], {
  providerChapterId: "mangadex:" + chapterId,
  rawLabel: "Unnumbered source entry",
  rawNumber: null,
  title: "Prologue",
  language: "pt",
  scanlationGroup: null,
  releaseDateMillis: null,
});
assert.equal(requests.some(url => url.searchParams.get("translatedLanguage[]") === "pt"), true);

requestedLanguage = "es";
chapter.attributes.translatedLanguage = "es";
const spanish = await dex.chapters({
  binding: { externalWorkId: "mangadex:" + mangaId, facetId: requestedLanguage },
});
assert.equal(spanish.items[0].rawNumber, null);
assert.equal(spanish.items[0].language, "es");

const nativeRow = {
  providerChapterId: "mangadot:uploads:8001",
  rawLabel: "Unnumbered source entry",
  rawNumber: null,
  title: "Special",
  language: "en",
  scanlationGroup: null,
  releaseDateMillis: null,
};
const nativeRaw = JSON.stringify({ items: [nativeRow], nextCursor: null });
const native = await bridge.futureMangaDotChaptersViaNativeHost(
  { binding: { externalWorkId: "mangadot:131", facetId: "en" } },
  {
    async start(id, language) {
      assert.equal(id, "mangadot:131");
      assert.equal(language, "en");
      return nativeRaw;
    },
    async next() {
      throw new Error("Unexpected continuation");
    },
  },
);
assert.deepEqual(native.items, [nativeRow]);
await assert.rejects(
  bridge.futureMangaDotChaptersViaNativeHost(
    { binding: { externalWorkId: "mangadot:131", facetId: "en" } },
    {
      async start() { return JSON.stringify({ items: [{ ...nativeRow, rawNumber: "null" }], nextCursor: null }); },
      async next() { throw new Error("Unexpected continuation"); },
    },
  ),
  /INVALID_SOURCE_CHAPTER/,
);

console.log("MANGAALL_UNNUMBERED_OBSERVATIONS|mangadex=OBSERVED_WITHOUT_NUMBER|mangadot_native=RAW_NULL_PRESERVED|canonical=NOT_GRANTED|network=MOCK_ONLY");
