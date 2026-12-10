import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root=process.argv[2];
const load=p=>import(pathToFileURL(path.join(root,p)).href);
const {createMangaAllReading,EXPERIMENTAL_SOURCE_IDS}=await load("modules/router.js");
const {createExperimentalCatalogAdapter}=await load("modules/sources/experimental-contract.js");
const events=[], calls=[];
const sources=EXPERIMENTAL_SOURCE_IDS;
const adapters=Object.fromEntries(sources.map(source=>[source,{
  async lookup(request) {
    calls.push(source);
    const prefix=source==="mangafire"?"":source+":";
    return {items:[{externalWorkId:prefix+"a",title:"Fixture"},{externalWorkId:prefix+"b",title:"Unrelated"}],nextCursor:null};
  },
}]));
let forbidden=false;
adapters.kagane=createExperimentalCatalogAdapter("kagane",{
  async lookup({language}) {
    if(forbidden) throw Object.assign(Error("MangaAll HTTP 403"),{httpStatus:403});
    return {items:[{id:"a",title:"Fixture",language}],nextCursor:null};
  },
  async chapters({workId,language,cursor}) {
    return {items:[{id:cursor?"2":"1",workId,language,number:cursor?2:1,available:true}],nextCursor:cursor?null:"next"};
  },
});
const router=createMangaAllReading(adapters,sources,event=>events.push(event));
for (const [language,expected] of [["en",8],["pt-br",7],["pt",6],["es",7]]) {
  events.length=0;
  const page=await router.lookup({titles:["Fixture"],requestedLanguage:language});
  assert.equal(page.items.length,expected);
  assert.equal(events.filter(e=>e.outcome==="published").reduce((sum,e)=>sum+e.published,0),expected);
  assert.equal(events.filter(e=>e.outcome==="unsupported_language").length,8-expected);
}
forbidden=true;
const partial=await router.lookup({titles:["Fixture"],requestedLanguage:"en"});
assert.equal(partial.items.length,7);
assert.equal((await router.lookup({titles:["Fixture"],requestedLanguage:"en",cursor:partial.nextCursor})).lookupHttpStatus,403);
forbidden=false;
const binding={externalWorkId:"kagane:a",facetId:"pt-br"};
const first=await router.chapters({binding});
assert.equal(first.nextCursor,"next");
assert.equal((await router.chapters({binding,cursor:first.nextCursor})).nextCursor,null);
await assert.rejects(router.pages({binding,providerChapterId:"kagane:1"}),/not authorized/);
const bad=createExperimentalCatalogAdapter("onisaga",{
  async lookup(){return {items:[],nextCursor:null}},
  async chapters(){return {items:[{id:"1",workId:"a",language:"pt-br",available:false}],nextCursor:null}},
});
await assert.rejects(bad.chapters({binding:{externalWorkId:"onisaga:a",facetId:"pt-br"}}),/invalid API response/);
assert.equal((await createMangaAllReading(adapters).lookup({titles:["Fixture"],requestedLanguage:"en"})).items.length,3);
console.log("EIGHT_SOURCE_CONTRACT fixture assertions passed; no live authorization or page delivery");
