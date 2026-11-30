import assert from "node:assert/strict";
import { createMangaAllReading } from "../providers/mangaall/modules/router.js";
import fire from "../providers/mangaall/modules/sources/mangafire/main.js";

let items = [];
let meta = { hasNext: false };
let calls = 0;
globalThis.tsuzuki = {
  http: {
    async request(method, url) {
      assert.equal(method, "GET");
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://mangafire.to");
      assert.equal(parsed.pathname, "/api/titles/sample/chapters");
      calls++;
      return JSON.stringify({ statusCode: 200, body: JSON.stringify({ items, meta }) });
    },
  },
};
const binding = { providerId: "app.tsuzuki.mangaall", externalWorkId: "mangafire:sample", facetId: "en" };
const router = createMangaAllReading({ mangafire: fire.reading });
const row = (id, number, name, type = "fan", volume = 1, language = "en") =>
  ({ id, number, name, type, volume, language, createdAt: 123 });
items = [
  row("101", 510, "S7-44"),
  row("102", 510, "S7-44", "official"),
  row("103", 510, "S7-45"),
  row("104", 510, "S7-44", "fan", 2),
  row("105", 510, "S7-44", "fan", 1, "es"),
  row("106", 0, "Volume 112"),
  row("107", 0, "Prologue"),
];
const ordinary = await router.chapters({ binding });
assert.deepEqual(ordinary.items.map(r => r.providerChapterId), ["mangafire:102", "mangafire:104", "mangafire:107"]);
const evidence = await router.chapters({ binding, inventoryEvidenceVersion: 1 });
assert.deepEqual(evidence.items.map(r => r.providerChapterId),
  ["mangafire:101", "mangafire:102", "mangafire:103", "mangafire:104", "mangafire:107"]);
assert.deepEqual(evidence.items.slice(0, 3).map(r => [r.rawNumber, r.title]),
  [[510, "S7-44"], [510, "S7-44"], [510, "S7-45"]]);
assert.equal(evidence.nextCursor, null);
assert.deepEqual(await router.chapters({ binding, inventoryEvidenceVersion: 2 }), ordinary);
items = [row("101", 510, "S7-44"), row("101", 510, "S7-44")];
assert.equal((await router.chapters({ binding, inventoryEvidenceVersion: 1 })).items.length, 1);
for (const other of [row("101", 511, "S7-45"), row("101", 510, "S7-45"), row("101", 510, "S7-44", "official")]) {
  items = [row("101", 510, "S7-44"), other];
  await assert.rejects(router.chapters({ binding, inventoryEvidenceVersion: 1 }), /conflicting chapter release ID/);
}
items = [row("101", 510, "S7-44"), row("102", 510, "S7-44")];
meta = { hasNext: true };
assert.equal((await router.chapters({ binding, inventoryEvidenceVersion: 1 })).nextCursor, "2");
const before = calls;
await assert.rejects(router.chapters({ binding: { ...binding, externalWorkId: "mangadex:sample" }, inventoryEvidenceVersion: 1 }));
assert.equal(calls, before);
console.log("MANGAFIRE_VARIANTS|diagnostic=PASS|default=UNCHANGED|network=NOT_RUN|canonical=NOT_GRANTED");
