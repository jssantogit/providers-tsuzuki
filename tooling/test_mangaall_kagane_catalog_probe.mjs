import assert from "node:assert/strict";
import { probeFacet } from "./probe_mangaall_kagane_catalog.mjs";

const hit = { externalWorkId: "kagane:fixture", title: "Fixture", language: "pt-br",
  authors: ["Author"], detailOutcome: "VERIFIED_NO_ALIASES" };
let chapters = 0;
const adapter = {
  lookup: async () => ({items: [hit], nextCursor: null}),
  chapters: async ({binding}) => {
    chapters++;
    assert.equal(binding.facetId, "pt-br");
    return {items: [{language: "pt-br", rawNumber: 1}], nextCursor: null};
  },
  pages: () => { throw Error("Catalog probe must not request pages"); },
};
const run = value => probeFacet(value, "Fixture", "pt-br");
const valid = await run(adapter);
assert.equal(valid.outcome, "catalog_observed");
assert.equal(valid.chapterOneObserved, true);
assert.equal(valid.nativeReaderReady, false);
assert.equal(chapters, 1);
const ambiguous = await run({...adapter, lookup: async () => ({
  items: [hit, {...hit, externalWorkId: "kagane:other"}], nextCursor: null,
})});
assert.equal(ambiguous.outcome, "ambiguous");
const denied = await run({...adapter, lookup: async () => ({
  items: [{...hit, detailHttpStatus: 403}], nextCursor: null,
})});
assert.equal(denied.outcome, "http_403");
assert.equal(denied.phase, "detail");
const dns = await run({...adapter, lookup: async () => {
  throw Object.assign(Error("private upstream details"), {cause: {code: "ENOTFOUND"}});
}});
assert.equal(dns.outcome, "transport_dns");
assert.equal(JSON.stringify(dns).includes("private"), false);
const partial = await run({...adapter, lookup: async () => ({items: [hit], nextCursor: "2"})});
assert.equal(partial.outcome, "lookup_incomplete_or_no_match");
assert.equal(chapters, 1);
const absent = await run({...adapter, lookup: async () => ({items: [], nextCursor: null})});
assert.equal(absent.outcome, "lookup_incomplete_or_no_match");
assert.equal(chapters, 1);
console.log("MANGAALL_KAGANE_CATALOG_PROBE=PASS");
