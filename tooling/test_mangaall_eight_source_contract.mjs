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
for (const [language,expected] of [["en",8],["pt-br",7],["pt",7],["es",7]]) {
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

// Reader delivery is a distinct stage; a source lookup is not proof of pages.
const deliveryEvents=[];
let mode="ok";
const delivery=createMangaAllReading({atsumaru:{
  async lookup(){throw Error("unexpected lookup")},
  async chapters(){return {items:mode==="invalid"?null:[{providerChapterId:"atsumaru:a:1",language:"en"}],nextCursor:null}},
  async pages(){
    if(mode==="blocked")throw Object.assign(Error("private upstream message"),{httpStatus:403});
    return {type:"page_list",pages:mode==="invalid"?[]:[{url:"https://example.invalid/1"},{url:"https://example.invalid/2"}]};
  },
}},["atsumaru"],event=>deliveryEvents.push(event));
const atsuBinding={externalWorkId:"atsumaru:a",facetId:"en"};
assert.deepEqual(await delivery.lookup({titles:["Fixture"],requestedLanguage:"pt-br"}),{items:[],nextCursor:null});
assert.equal(deliveryEvents.pop().outcome,"unsupported_language");
const input={binding:atsuBinding,providerChapterId:"atsumaru:a:1"};
assert.equal((await delivery.pages(input)).pages.length,2);
assert.deepEqual(deliveryEvents.map(x=>[x.stage,x.outcome]),[["pages","started"],["pages","received"]]);
assert.equal(deliveryEvents.at(-1).published,2);
deliveryEvents.length=0;
mode="blocked";
await assert.rejects(delivery.pages(input),/private upstream message/);
assert.equal(deliveryEvents.at(-1).httpStatus,403);
assert(!JSON.stringify(deliveryEvents).includes("private upstream message"));
mode="invalid";
await assert.rejects(delivery.pages(input),/invalid source pages/);
assert.equal(deliveryEvents.at(-1).code,"INVALID_RESPONSE");
await assert.rejects(delivery.chapters(input),/invalid chapter response/);
assert.equal(deliveryEvents.at(-1).stage,"chapters");
assert.equal(deliveryEvents.at(-1).code,"INVALID_RESPONSE");
assert.equal(deliveryEvents.at(-1).outcome,"failed");


const {assertReadingReadyAdapters}=await load("modules/router.js");
assert.throws(()=>assertReadingReadyAdapters({atsumaru:{
  lookup(){},chapters(){},pages(){},
}},["atsumaru"]),/incomplete reading source/);
const mangaBallCatalog=(await load("modules/sources/mangaball/catalog.js")).createMangaBallAdapter(async()=>{throw Error("unexpected network")});
assert.throws(()=>assertReadingReadyAdapters({mangaball:mangaBallCatalog},["mangaball"]),/incomplete reading source/);

const {createComickCatalogAdapter}=await load("modules/sources/comick/catalog.js");
const origin="https://images.example.invalid";
for(const source of ["kagane","onisaga","comick"]) {
  const binding={externalWorkId:source+":work",facetId:"pt-br"};
  let mode="ok";
  const read=async({workId,chapterId,language})=>({
    workId,chapterId,language:mode==="language"?"en":language,available:true,
    pages:mode==="empty"?[]:[
      {index:0,url:mode==="origin"?"https://other.invalid/a":origin+"/a?sig=fixture"},
      {index:mode==="order"?0:1,url:origin+"/b"},
    ],
  });
  const transport={
    async lookup(){return {items:[{id:"work",title:"Fixture"}],nextCursor:null}},
    async chapters({workId,language}){return {items:[{id:"one",workId,language,number:1,available:true}],nextCursor:null}},
    pages:read,
  };
  const api=async()=>({total:1,chapters:[{hid:"one",lang:"pt-br",comic_hid:"work",chap:"1"}]});
  const ready=source==="comick"?createComickCatalogAdapter(api,{readChapter:read,imageOrigins:[origin]}):
    createExperimentalCatalogAdapter(source,transport,{imageOrigins:[origin]});
  const partial=source==="comick"?createComickCatalogAdapter(api):
    createExperimentalCatalogAdapter(source,transport);
  assert.throws(()=>assertReadingReadyAdapters({[source]:partial},[source]),/incomplete reading source/);
  assertReadingReadyAdapters({[source]:ready},[source]);
  const routed=createMangaAllReading({[source]:ready},[source]);
  const chapters=await routed.chapters({binding});
  assert.equal(chapters.items[0].providerChapterId,source+":work:one");
  const input={binding,providerChapterId:chapters.items[0].providerChapterId};
  assert.deepEqual((await routed.pages(input)).pages,[{url:origin+"/a?sig=fixture"},{url:origin+"/b"}]);
  for(const invalid of ["language","empty","origin","order"]) {
    mode=invalid;
    await assert.rejects(routed.pages(input));
  }
  await assert.rejects(routed.pages({...input,providerChapterId:source+":wrong:one"}),/chapter source mismatch/);
}

console.log("EIGHT_SOURCE_CONTRACT fixture assertions passed; no live authorization or page delivery");
