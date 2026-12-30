import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
const calls = [];
const title = {id:"work1",title:"Fixture",slug:"fixture",alt_titles:["Alternative"],authors:[{name:"Creator"}]};
const chapter = {id:123,number:1,name:"Opening",type:"official",created_at:12,language:"en"};
const meta = {last_page:1,has_more:false};
let denial = null;
globalThis.tsuzuki = {http: {async request(method,url,headers) {
  assert.equal(method,"GET");
  assert.deepEqual(JSON.parse(headers),{Accept:"application/json"});
  const target = new URL(url);
  assert.equal(target.origin,"https://mangafire.to");
  assert.equal(target.searchParams.has("vrf"),false); // Signing remains entirely in Host.
  calls.push(target.pathname);
  if (denial != null) return JSON.stringify({statusCode:denial,body:""});
  let body;
  if (target.pathname === "/api/v2/titles") body={data:[title],meta:{page:1,limit:20,has_more:false}};
  else if (target.pathname === "/api/v2/titles/work1") body={data:title};
  else if (target.pathname === "/api/v2/titles/work1/chapters") body={data:[chapter],meta};
  else if (target.pathname === "/api/v2/chapters/123") {
    body={data:{id:123,language:"en",titleHid:"work1",pages:{items:[{url:"https://example.invalid/p1"}]}}};
  } else throw Error("Unexpected route");
  return JSON.stringify({statusCode:200,body:JSON.stringify(body)});
}}};
const { default: source } = await import(pathToFileURL(path.join(root,"modules/sources/mangafire/main.js")));
const input = {titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2};
const found = await source.reading.lookup(input);
assert.equal(found.items[0].externalWorkId,"work1");
assert.deepEqual(found.items[0].authors,["Creator"]);
assert.deepEqual(found.items[0].aliases,["Alternative"]);
const binding={externalWorkId:"work1",facetId:"en"};
const inventory=await source.reading.chapters({binding});
assert.equal(inventory.items[0].providerChapterId,"123");
assert.equal(inventory.nextCursor,null);
const pages=await source.reading.pages({binding,providerChapterId:"123"});
assert.equal(pages.pages[0].url,"https://example.invalid/p1");
assert.deepEqual(calls,["/api/v2/titles","/api/v2/titles/work1","/api/v2/titles/work1/chapters","/api/v2/chapters/123"]);
for (const status of [401,403,404,429]) {
  denial=status;
  const before=calls.length;
  await assert.rejects(source.reading.lookup(input),error=>error.httpStatus===status);
  assert.equal(calls.length,before+1);
}
console.log("MANGAALL_CODE19_RUNTIME=PASS|OFFLINE_ONLY");
