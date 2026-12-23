import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { lookupTitleMatches } from "../providers/mangaall/modules/router.js";
import { BASE_URL, createMangaFireV2Client, isTerminalMangaFireFailure } from "./mangafire_v2_client.mjs";

// Use the actual MangaALL source implementation with a fixture-only transport.
// Its production imports and signed package remain untouched.
const source = await readFile(new URL("../providers/mangaall/modules/sources/mangafire/main.js", import.meta.url), "utf8");
const calls = [];
const title = {id:"work1",title:"Fixture",slug:"fixture",alt_titles:["Alternative"],authors:[{name:"Creator"}]};
const chapter = {id:"chapter1",number:1,name:"Opening",type:"official",created_at:12,language:"en"};
const meta = {last_page:1,has_more:false};
let override = null;
const client = createMangaFireV2Client(async (method, url, headers) => {
  assert.equal(method,"GET");
  assert.deepEqual(JSON.parse(headers),{Accept:"application/json"});
  calls.push(url);
  if (override) return JSON.stringify(override);
  let body;
  if (url.startsWith(BASE_URL+"/api/v2/titles?")) body={data:[title],meta};
  else if (url === BASE_URL+"/api/v2/titles/work1") body={data:title};
  else if (url.startsWith(BASE_URL+"/api/v2/titles/work1/chapters?")) {
    const page = Number(new URL(url).searchParams.get("page"));
    body=page===1
      ? {data:[chapter],meta:{last_page:2,has_more:true}}
      : {data:[{...chapter,id:"chapter2",number:2}],meta:{last_page:2,has_more:false}};
  } else if (url === BASE_URL+"/api/v2/chapters/chapter1") {
    body={data:{id:"chapter1",language:"en",titleHid:"work1",pages:{items:[{url:"https://example.invalid/p1"}]}}};
  } else throw Error("Unexpected route");
  return JSON.stringify({statusCode:200,body:JSON.stringify(body)});
});
const body = source.replace(
  /^import \{ BASE_URL, chaptersForTitle, pagesForChapter, searchTitles, titleDetails, isTerminalMangaFireFailure \} from "\.\/modules\/api\.js";$/m,
  "",
).replace(/^import \{ lookupTitleMatches \} from "\.\.\/\.\.\/router\.js";$/m,"")
  .replace("export default {","return {");
assert.notEqual(body,source);
const adapter = new Function("BASE_URL","chaptersForTitle","pagesForChapter","searchTitles","titleDetails",
  "isTerminalMangaFireFailure","lookupTitleMatches", body)(
    BASE_URL,client.chaptersForTitle,client.pagesForChapter,client.searchTitles,client.titleDetails,
    isTerminalMangaFireFailure,lookupTitleMatches,
  ).reading;
const input = {titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2};
const result = await adapter.lookup(input);
assert.equal(result.items[0].externalWorkId,"work1");
assert.deepEqual(result.items[0].authors,["Creator"]);
assert.deepEqual(result.items[0].aliases,["Alternative"]);
assert.equal(new URL(calls[0]).searchParams.get("languages[]"),"en");
const binding = {externalWorkId:"work1",facetId:"en"};
const first = await adapter.chapters({binding});
assert.equal(first.items[0].providerChapterId,"chapter1");
assert.equal(first.items[0].releaseDateMillis,12000);
assert.equal(first.nextCursor,"chapters:en:work1:2");
const second = await adapter.chapters({binding,cursor:first.nextCursor});
assert.equal(second.items[0].providerChapterId,"chapter2");
assert.equal(second.nextCursor,null);
assert.equal(new URL(calls.find(u=>u.includes("/chapters?"))).searchParams.get("with_total"),"1");
const pages = await adapter.pages({binding,providerChapterId:"chapter1"});
assert.equal(pages.pages[0].url,"https://example.invalid/p1");
const before = calls.length;
await assert.rejects(adapter.chapters({binding,cursor:"chapters:es:work1:2"}));
assert.equal(calls.length,before);
for (const status of [401,403,404,429]) {
  override = {statusCode:status,body:""};
  const prior = calls.length;
  await assert.rejects(adapter.lookup(input), e=>e.httpStatus===status);
  assert.equal(calls.length,prior+1);
}
override = {statusCode:200,body:"<html>challenge</html>"};
await assert.rejects(adapter.lookup(input),e=>e.challengeRequired===true);
override = {statusCode:200,body:"encrypted-response"};
await assert.rejects(adapter.lookup(input),SyntaxError);
override = {statusCode:200,body:JSON.stringify({data:[{...title,id:"wrong"}]})};
await assert.rejects(adapter.lookup(input),SyntaxError);
override = {statusCode:200,body:JSON.stringify({data:[{...chapter,language:"es"}],meta})};
await assert.rejects(adapter.chapters({binding}),SyntaxError);
override = {statusCode:200,body:JSON.stringify({data:{id:"other",pages:{items:[{url:"https://example.invalid/p1"}]}}})};
await assert.rejects(adapter.pages({binding,providerChapterId:"chapter1"}),SyntaxError);
console.log("MANGAFIRE_V2_ADAPTER_FIXTURES=PASS|NETWORK=ZERO");
