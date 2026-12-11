import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2];
const load=p=>import(pathToFileURL(path.join(root,p)).href);
const {createComickCatalogAdapter}=await load("modules/sources/comick/catalog.js");
const {createMangaBallAdapter}=await load("modules/sources/mangaball/catalog.js");
const input={titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:1,editorialEvidenceVersion:1,coverageEvidenceVersion:1};
let calls=0;
const comick=createComickCatalogAdapter(async(method,route)=>{
  if(route==="/v1.0/search/")return [{hid:"a",title:"Fixture"},{hid:"b",title:"Fixture"}];
  calls++;
  throw Object.assign(Error("MangaAll HTTP 403"),{httpStatus:403});
});
const result=await comick.lookup(input);
assert.equal(calls,1);
assert.equal(result.items.length,2);
assert(result.items.every(x=>x.detailOutcome==="DETAIL_FAILED"&&!x.authors));
assert.equal(result.items[0].detailHttpStatus,403);
assert.equal(result.items[1].detailHttpStatus,undefined);
let ballCalls=0;
const ball=createMangaBallAdapter(async(method,route)=>{
  if(route.includes("search-advanced"))return {data:[{id:"a",name:"Fixture"},{id:"b",name:"Fixture"}],pagination:{page:1,total_pages:1}};
  ballCalls++;
  throw Error("MangaAll HTTP 429");
});
const partial=await ball.lookup(input);
assert.equal(ballCalls,1);
assert.equal(partial.items.length,2);
assert(partial.items.every(x=>x.detailOutcome==="DETAIL_FAILED"&&!x.authors));
assert.equal(partial.items[0].detailHttpStatus,429);
assert.equal(partial.items[1].detailHttpStatus,undefined);
const mismatch=createComickCatalogAdapter(async(method,route)=>{
  if(route==="/v1.0/search/")return [{hid:"a",title:"Fixture"}];
  return {comic:{hid:"different",title:"Fixture",slug:"fixture"}};
});
await assert.rejects(mismatch.lookup(input),/invalid API response/);
const preview=createMangaBallAdapter(async(method,route)=>{
  if(route.includes("search-advanced")) return {data:[{id:"a",name:"Fixture"}],pagination:{page:1,total_pages:1}};
  if(route.includes("title/detail")) return {data:{id:"a",name:"Fixture",author:[{name:"Creator"}]}};
  throw Error("MangaAll HTTP 503");
});
const incomplete=(await preview.lookup(input)).items[0];
assert.equal(incomplete.coverageOutcome,"FAILED");
assert.equal(incomplete.coverageObservedCount,undefined);
assert.deepEqual(incomplete.authors,["Creator"]);
const tooMany=createComickCatalogAdapter(async(method,route)=>{
  if(route==="/v1.0/search/") return [{hid:"a",title:"Fixture"}];
  return {comic:{hid:"a",title:"Fixture",slug:"fixture"},authors:Array.from({length:9},(_,i)=>({name:"Author "+i}))};
});
assert.deepEqual((await tooMany.lookup(input)).items[0].authors,[]);
console.log("MANGAALL_DETAIL_PARTIAL=PASS");
