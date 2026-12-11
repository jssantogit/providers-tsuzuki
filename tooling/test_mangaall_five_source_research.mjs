import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
const root=process.argv[2];
const load=p=>import(pathToFileURL(path.join(root,p)).href);
const {createMangaAllLookupV2Candidate}=await load("modules/v2-candidate.js");
const {createComickCatalogAdapter}=await load("modules/sources/comick/catalog.js");
const {createMangaBallAdapter}=await load("modules/sources/mangaball/catalog.js");
const sources=["mangadex","mangadot","mangafire","comick","mangaball"];
const languages=["en","pt-br","es","pt"];
let facet="en", blocked=false, foreign=false, requests=0;
const comick=createComickCatalogAdapter(async(method,route,params)=>{
  requests++;
  assert.equal(method,"GET");
  if(blocked) throw Object.assign(Error("MangaAll HTTP 403"),{httpStatus:403});
  if(route==="/v1.0/search/") return [{hid:"C123",title:"Fixture"}];
  if(route==="/v1.0/comic/C123") return {comic:{hid:"C123",slug:"fixture",title:"Fixture"},authors:[{name:"Writer"}]};
  assert.equal(route,"/v1.0/comic/C123/chapters");
  assert.equal(Object.fromEntries(params).lang,facet);
  return {total:1,chapters:[{hid:"CC1",chap:"1",lang:foreign?"fr":facet}]};
});
const ball=createMangaBallAdapter(async(method,route,params,body)=>{
  requests++;
  if(route==="/api/v1/title/search-advanced") return {code:200,data:[{id:"B123",name:"Fixture"}],pagination:{page:1,total_pages:1}};
  if(route==="/api/v1/title/detail/B123") return {code:200,data:{id:"B123",name:"Fixture",author:[{name:"Writer"}]}};
  assert.equal(method,"POST");
  assert.equal(body.title_id,"B123");
  return {code:200,ALL_CHAPTERS:[{number_float:1,translations:languages.map(lang=>({id:"B-"+lang,language:lang}))}]};
});
const adapters=Object.fromEntries(sources.slice(0,3).map(s=>[s,{
  async lookup(){return {items:[{externalWorkId:(s==="mangafire"?"":s+":")+"stub",title:"Fixture"}],nextCursor:null}},
  async chapters(){return {items:[{providerChapterId:(s==="mangafire"?"":s+":")+"ch1",rawLabel:"Ch. 1",rawNumber:1,language:facet}],nextCursor:null}},
}]));
Object.assign(adapters,{comick,mangaball:ball});
const router=createMangaAllLookupV2Candidate(adapters,sources);
const legacy=createMangaAllLookupV2Candidate(adapters);
let matrix=0;
for(const language of languages){
  facet=language;
  const lookup=await router.lookup({titles:["Fixture"],requestedLanguage:facet});
  assert.equal(lookup.items.length,5);
  const diagnostic=await router.lookup({titles:["Fixture"],requestedLanguage:facet,diagnosticsVersion:2});
  assert.equal(diagnostic.sourceStatuses.length,5);
  assert.equal(diagnostic.eligibleForReader,false);
  assert.equal(diagnostic.eligibleForCanonicalBinding,false);
  for(const item of lookup.items){
    const binding={externalWorkId:item.externalWorkId,facetId:facet};
    const page=await router.chapters({binding});
    assert.equal(page.items[0].language,facet);
    assert.equal(page.items[0].rawNumber,1);
    matrix++;
  }
  const c={externalWorkId:"comick:C123",facetId:facet};
  const b={externalWorkId:"mangaball:B123",facetId:facet};
  await assert.rejects(router.pages({binding:c,providerChapterId:"comick:CC1"}),/not verified/);
  await assert.rejects(router.pages({binding:b,providerChapterId:"mangaball:B-"+facet}),/not authorized/);
  await assert.rejects(router.chapters({binding:c,cursor:"comick:C123:fr:2"}),/cursor/);
  foreign=true;
  await assert.rejects(router.chapters({binding:c}),/invalid API response/);
  foreign=false;
  blocked=true;
  const partial=await router.lookup({titles:["Fixture"],requestedLanguage:facet});
  assert.equal(partial.items.length,4);
  const before=requests;
  const failure=await router.lookup({titles:["Fixture"],requestedLanguage:facet,cursor:partial.nextCursor});
  assert.equal(failure.lookupHttpStatus,403);
  assert.equal(requests,before);
  blocked=false;
}
assert.equal(matrix,20);
const before=requests;
assert.equal((await legacy.lookup({titles:["Fixture"],requestedLanguage:"en"})).items.length,3);
await assert.rejects(legacy.chapters({binding:{externalWorkId:"comick:C123",facetId:"en"}}),/unknown source/);
assert.equal(requests,before);
assert.throws(()=>createMangaAllLookupV2Candidate(adapters,["comick","unknown"]),/invalid source registry/);
console.log("MANGAALL_FIVE_SOURCE_RESEARCH=PASS|pairs=20|synthetic=YES|reader_new_sources=DENIED|default_registry=3|network=NONE");
