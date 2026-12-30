import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
const calls = [];
const title = {id:"work1",title:"Fixture",slug:"fixture",alt_titles:["Alternative"],authors:[{name:"Creator"}]};
const chapter = {id:123,number:1,name:"Opening",type:"official",created_at:12,language:"en"};
const meta = {last_page:1,has_more:false};
let denial = null;
let lookupScenario = null;
const searchRequests = [];
globalThis.tsuzuki = {http: {async request(method,url,headers) {
  assert.equal(method,"GET");
  assert.deepEqual(JSON.parse(headers),{Accept:"application/json"});
  const target = new URL(url);
  assert.equal(target.origin,"https://mangafire.to");
  assert.equal(target.searchParams.has("vrf"),false); // Signing remains entirely in Host.
  calls.push(target.pathname);
  if (denial != null) return JSON.stringify({statusCode:denial,body:""});
  let body;
  if (target.pathname === "/api/v2/titles") {
    const query = target.searchParams.get("keyword");
    const page = Number(target.searchParams.get("page"));
    searchRequests.push([query,page]);
    body = lookupScenario ? lookupScenario(query,page) : {data:[title],meta};
  }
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
denial=404;
const beforeStale=calls.length;
const stale=await source.reading.pages({binding,providerChapterId:"999",chapterNumber:1});
assert.equal(stale.type,"page_failure");
assert.equal(stale.pageFailureStage,"STALE_CHAPTER_MAPPING");
assert.deepEqual(calls.slice(beforeStale),["/api/v2/chapters/999"]);
denial=null;
const lookupInput={titles:["Fixture"],requestedLanguage:"en"};
const twoPages=(data,page)=>({data,meta:{last_page:2,has_more:page===1}});
const secondTitle={...title,id:"work2",slug:"fixture-two"};
lookupScenario=(query,page)=>twoPages(page===1?[title]:[secondTitle],page);
searchRequests.length=0;
const first=await source.reading.lookup(lookupInput);
assert.deepEqual(first.items.map(x=>x.externalWorkId),["work1"]);
assert.ok(first.nextCursor && first.nextCursor.length<=64);
const second=await source.reading.lookup({...lookupInput,cursor:first.nextCursor});
assert.deepEqual(second.items.map(x=>x.externalWorkId),["work2"]);
assert.equal(second.nextCursor,null);
assert.deepEqual(searchRequests,[["Fixture",1],["Fixture",2]]);
const beforeInvalid=calls.length;
for (const invalid of [
  {...lookupInput,cursor:"unrelated"},
  {...lookupInput,requestedLanguage:"es",cursor:first.nextCursor},
  {...lookupInput,titles:["Another"],cursor:first.nextCursor},
]) await assert.rejects(source.reading.lookup(invalid),/lookup cursor is invalid/);
assert.equal(calls.length,beforeInvalid);

// An empty filtered page isn't terminal. Exhaust the first spelling before
// trying a later spelling, but don't try alternatives after a prior match.
lookupScenario=(query,page)=>query==="Missing"
  ? twoPages(page===1?[{...title,id:"other",title:"Other",alt_titles:["Unrelated"]}]:[],page)
  : {data:[title],meta};
searchRequests.length=0;
const alternateInput={titles:["Missing","Fixture"],requestedLanguage:"en"};
const miss=await source.reading.lookup(alternateInput);
assert.deepEqual(miss.items,[]);
assert.ok(miss.nextCursor);
const alternate=await source.reading.lookup({...alternateInput,cursor:miss.nextCursor});
assert.deepEqual(alternate.items.map(x=>x.externalWorkId),["work1"]);
assert.equal(alternate.nextCursor,null);
assert.deepEqual(searchRequests,[["Missing",1],["Missing",2],["Fixture",1]]);
lookupScenario=(query,page)=>twoPages(page===1?[title]:[],page);
searchRequests.length=0;
const matchedInput={titles:["Fixture","Alternative"],requestedLanguage:"en"};
const matched=await source.reading.lookup(matchedInput);
const exhausted=await source.reading.lookup({...matchedInput,cursor:matched.nextCursor});
assert.equal(exhausted.nextCursor,null);
assert.deepEqual(exhausted.items,[]);
assert.deepEqual(searchRequests,[["Fixture",1],["Fixture",2]]);

// The actual router advances only the source that provided a continuation.
const {createMangaAllReading}=await import(pathToFileURL(path.join(root,"modules/router.js")));
let healthyCalls=0;
const healthy={async lookup() {
  healthyCalls++;
  return {items:[{externalWorkId:"mangaball:healthy",title:"Fixture",aliases:[],language:"en"}],nextCursor:null};
}};
lookupScenario=(query,page)=>twoPages(page===1?[title]:[secondTitle],page);
searchRequests.length=0;
const router=createMangaAllReading({mangafire:source.reading,mangaball:healthy},["mangafire","mangaball"]);
const readerBinding={...binding,externalWorkId:"mangafire:work1"};
denial=404;
const readerStart=calls.length;
const failed=await router.pages({binding:readerBinding,providerChapterId:"mangafire:1234567",chapterNumber:1});
assert.deepEqual(failed,{type:"page_failure",pageFailureStage:"STALE_CHAPTER_MAPPING"});
assert.deepEqual(calls.slice(readerStart),["/api/v2/chapters/1234567"]);
denial=null;
assert.equal((await router.pages({binding:readerBinding,providerChapterId:"mangafire:123"})).type,"page_list");
const routedFirst=await router.lookup(lookupInput);
assert.deepEqual(new Set(routedFirst.items.map(x=>x.externalWorkId)),new Set(["mangafire:work1","mangaball:healthy"]));
assert.ok(routedFirst.nextCursor);
const routedSecond=await router.lookup({...lookupInput,cursor:routedFirst.nextCursor});
assert.deepEqual(routedSecond.items.map(x=>x.externalWorkId),["mangafire:work2"]);
assert.equal(routedSecond.nextCursor,null);
assert.equal(healthyCalls,1);
assert.deepEqual(searchRequests,[["Fixture",1],["Fixture",2]]);

// An upstream claiming more than the local budget must never cause a ninth
// request or be silently reported as a completed empty lookup.
lookupScenario=()=>({data:[],meta:{last_page:12,has_more:true}});
searchRequests.length=0;
let cursor=null;
for(let page=1;page<=8;page++){
  const bounded=await source.reading.lookup({...lookupInput,cursor});
  assert.deepEqual(bounded.items,[]);
  assert.ok(bounded.nextCursor);
  cursor=bounded.nextCursor;
}
await assert.rejects(source.reading.lookup({...lookupInput,cursor}),/lookup page budget exhausted/);
assert.deepEqual(searchRequests,Array.from({length:8},(_,i)=>["Fixture",i+1]));
console.log("MANGAALL_V2_LOOKUP_PAGINATION=PASS|OFFLINE_ONLY");
