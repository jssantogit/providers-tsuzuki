import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const work = "11111111-2222-4333-8444-555555555555";
const chapter = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
let external;
let calls = 0;
globalThis.tsuzuki = { http: { async request(method, url) {
  const parsed = new URL(url);
  assert.equal(method, "GET");
  assert.equal(parsed.origin, "https://api.mangadex.org");
  assert.equal(parsed.pathname, "/chapter");
  assert.equal(parsed.searchParams.get("manga"), work);
  calls++;
  return JSON.stringify({ statusCode: 200, body: JSON.stringify({ result: "ok", offset: 0, total: 1,
    data: [{ type: "chapter", id: chapter, attributes: { chapter: "1", translatedLanguage: "en",
      ...(external === undefined ? {} : { externalUrl: external }) },
      relationships: [{ type: "manga", id: work }] }] }) });
}}};
const { chapters } = await import(pathToFileURL(path.resolve(process.argv[2],
  "modules/sources/mangadex/modules/mangadex.js")).href);
for (const [value, blocked] of [[undefined,false],[null,false],["",false],["  ",false],
  ["https://publisher.example/owned",true],[123,true]]) {
  external = value;
  const result = await chapters({ binding: { externalWorkId: "mangadex:" + work, facetId: "en" } });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].providerChapterId, "mangadex:" + chapter);
  assert.equal(result.items[0].rawNumber, 1);
  assert.equal(result.items[0].externalDeliveryOnly === true, blocked);
  assert.equal("externalUrl" in result.items[0], false);
  assert.equal(JSON.stringify(result).includes("publisher.example"), false);
}
assert.equal(calls, 6);
console.log("EXTERNAL_DELIVERY_OVERLAY_CONTRACT|cases=6|extra_requests=0");
