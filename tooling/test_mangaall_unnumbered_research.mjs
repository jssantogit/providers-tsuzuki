import assert from "node:assert/strict";
import { chapters } from "../providers/mangaall/modules/sources/mangadex/modules/mangadex.js";

const work = "11111111-2222-4333-8444-555555555555";
const ref = n => "aaaaaaaa-bbbb-4ccc-8ddd-" + String(n).padStart(12, "0");
const row = (n, chapter, title, overrides = {}) => ({
  type: "chapter", id: ref(n),
  attributes: { chapter, title, translatedLanguage: "en", ...overrides.attributes },
  relationships: overrides.relationships ?? [{ type: "manga", id: work }],
});
let rows = [];
globalThis.tsuzuki = { http: { async request(method, url) {
  const parsed = new URL(url);
  assert.equal(method, "GET");
  assert.equal(parsed.origin, "https://api.mangadex.org");
  assert.equal(parsed.pathname, "/chapter");
  assert.equal(parsed.searchParams.get("manga"), work);
  assert.deepEqual(parsed.searchParams.getAll("translatedLanguage[]"), ["en"]);
  return JSON.stringify({statusCode: 200, body: JSON.stringify({
    result: "ok", offset: 0, total: rows.length, data: rows,
  })});
}}};
const input = { binding: { externalWorkId: "mangadex:" + work, facetId: "en" } };
rows = [row(1, null, "Chapter 1"), row(2, "Special 2", "Episode 3"), row(3, "1", "Opening")];
const result = await chapters(input);
assert.equal(result.items.length, 3);
assert.equal(result.nextCursor, null);
assert.deepEqual(result.items.map(x => x.rawNumber), [null, null, 1]);
assert.deepEqual(result.items.map(x => x.rawLabel), ["Unnumbered", "Unnumbered", "Ch. 1 - Opening"]);
assert.deepEqual(result.items.map(x => x.title), ["Chapter 1", "Episode 3", "Opening"]);
assert.equal(new Set(result.items.map(x => x.providerChapterId)).size, 3);
rows = [row(1, null, "First"), row(1, null, "Second")];
await assert.rejects(chapters(input), /duplicate chapter/);
rows = [row(1, null, "Foreign", {relationships:[{type:"manga",id:ref(2)}]})];
await assert.rejects(chapters(input), /work mismatch/);
rows = [row(1, null, "Wrong language", {attributes:{translatedLanguage:"pt-br"}})];
await assert.rejects(chapters(input), /language mismatch/);
console.log("MANGADEX_UNNUMBERED|preservation=PASS|numbered=UNCHANGED|duplicate=REJECTED|foreign=REJECTED|facet=REJECTED");
