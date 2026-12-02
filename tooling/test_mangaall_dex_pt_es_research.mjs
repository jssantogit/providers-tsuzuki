import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const root = resolve(process.argv[2]);
const get = path => import(pathToFileURL(resolve(root, path)).href);
const manifest = JSON.parse(await readFile(resolve(root, "manifest.json")));
assert.deepEqual(manifest.contentLanguages, ["en", "pt-br", "pt", "es"]);
assert.equal(manifest.publication, undefined);
const {createMangaAllReading} = await get("modules/router.js");
const dex = await get("modules/sources/mangadex/modules/mangadex.js");
const manga = "11111111-2222-4333-8444-555555555555";
const chapter = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
let calls = [];
let lang = "pt";
let responseLanguage = null;
let foreignWork = false;
let empty = false;
const answer = data => JSON.stringify({statusCode:200,body:JSON.stringify({result:"ok",...data})});
globalThis.tsuzuki = {http:{async request(method, raw) {
  const url = new URL(raw);
  assert.equal(method,"GET");
  assert.equal(url.origin,"https://api.mangadex.org");
  calls.push(url);
  if (url.pathname === "/manga") {
    const offset = Number(url.searchParams.get("offset"));
    return answer({offset,total:2,data:[{type:"manga",id:manga,attributes:{title:{en:"Fixture"}}}]});
  }
  const item = {type:"chapter",id:chapter,attributes:{chapter:"1",translatedLanguage:responseLanguage ?? lang},
    relationships:[{type:"manga",id:foreignWork ? chapter : manga}]};
  if (url.pathname === "/chapter") {
    assert.deepEqual(url.searchParams.getAll("translatedLanguage[]"),[lang]);
    const offset = Number(url.searchParams.get("offset"));
    return answer({offset,total:empty ? 0 : 2,data:empty ? [] : [item]});
  }
  if (url.pathname === "/chapter/" + chapter) return answer({data:item});
  if (url.pathname === "/at-home/server/" + chapter)
    return answer({baseUrl:"https://uploads.mangadex.org",chapter:{hash:"1234567890abcdef",data:["page.png"]}});
  throw Error("Unexpected route");
}}};
const forbidden = new Proxy({}, {get(){throw Error("foreign source touched");}});
const router = createMangaAllReading({mangadex:dex,mangadot:forbidden,mangafire:forbidden});
const binding = facetId => ({externalWorkId:"mangadex:"+manga,facetId});
const lookup = (facet,cursor=null) => router.lookup({titles:["Fixture"],requestedLanguage:facet,cursor});
const chapters = (facet,cursor=null) => router.chapters({binding:binding(facet),cursor});
for (const facet of ["pt","es"]) {
  lang = facet;
  const first = await lookup(facet);
  assert.equal(first.items.length,1);
  assert.equal(JSON.parse(first.nextCursor).facet,facet);
  const before = calls.length;
  await assert.rejects(lookup(facet === "pt" ? "es" : "pt",first.nextCursor),/cursor/i);
  await assert.rejects(lookup("en",first.nextCursor),/cursor/i);
  await assert.rejects(lookup(facet,JSON.stringify({v:1,remaining:{mangadex:"1"}})),/cursor/i);
  assert.equal(calls.length,before);
  assert.equal((await lookup(facet,first.nextCursor)).nextCursor,null);
  const inventory = await chapters(facet);
  assert.equal(inventory.items[0].language,facet);
  assert.equal(inventory.nextCursor,"chapters:"+facet+":"+manga+":1");
  const count = calls.length;
  await assert.rejects(chapters(facet === "pt" ? "es" : "pt",inventory.nextCursor),/cursor/i);
  await assert.rejects(chapters(facet,"1"),/cursor/i);
  await assert.rejects(router.chapters({binding:{externalWorkId:"mangadex:"+chapter,facetId:facet},cursor:inventory.nextCursor}),/cursor/i);
  await assert.rejects(chapters(facet,"chapters:"+facet+":1"),/cursor/i);
  assert.equal(calls.length,count);
  assert.equal((await chapters(facet,inventory.nextCursor)).nextCursor,null);
  responseLanguage = "pt-br";
  await assert.rejects(chapters(facet),/language mismatch/i);
  const wrongPages = await router.pages({binding:binding(facet),providerChapterId:"mangadex:"+chapter,diagnosticsVersion:2});
  assert.deepEqual(wrongPages,{type:"page_failure",pageFailureStage:"CHAPTER_LANGUAGE_MISMATCH"});
  responseLanguage = null;
  foreignWork = true;
  await assert.rejects(chapters(facet),/work mismatch/i);
  foreignWork = false;
  const pages = await router.pages({binding:binding(facet),providerChapterId:"mangadex:"+chapter});
  assert.equal(pages.type,"page_list");
  assert.equal(pages.pages.length,1);
  empty = true;
  assert.deepEqual(await chapters(facet),{items:[],nextCursor:null});
  empty = false;
  const denied = calls.length;
  await assert.rejects(router.chapters({binding:{externalWorkId:"mangadot:317",facetId:facet}}),/unsupported language/i);
  await assert.rejects(router.pages({binding:{externalWorkId:"mangafire:abc",facetId:facet},providerChapterId:"mangafire:1"}),/unsupported language/i);
  assert.equal(calls.length,denied);
}
console.log("MANGAALL_PT_ES_OFFLINE|facets=2|lookup=PASS|cursor=PASS|chapters=PASS|pages=PASS|foreign_source=DENIED|network=MOCK_ONLY");
