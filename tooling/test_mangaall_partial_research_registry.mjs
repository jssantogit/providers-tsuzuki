import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2];
const load=p=>import(pathToFileURL(path.join(root,p)).href);
const {createEightSourceResearch}=await load("modules/eight-source-research.js");
const {createComickCatalogAdapter}=await load("modules/sources/comick/catalog.js");
const sources=["mangadex","mangadot","mangafire"];
const existing=Object.fromEntries(sources.map(source=>[source,{
  async lookup(){return {items:[{externalWorkId:source==="mangafire"?"one":source+":one",title:"Fixture"}],nextCursor:null}},
}]));
const logs=[];
const research=createEightSourceResearch(existing,{
  kagane:{
    async lookup({language}){return {items:[{id:"one",title:"Fixture",language}],nextCursor:null}},
    async chapters(){return {items:[],nextCursor:null}},
  },
},line=>logs.push(line));
assert.deepEqual(research.activeSourceIds,[...sources,"kagane"]);
assert.equal(research.researchSourceStatus.comick,"TRANSPORT_UNAVAILABLE");
assert.equal(research.researchSourceStatus.kagane,"CATALOG_CONTRACT_ONLY");
assert.equal((await research.lookup({titles:["Fixture"],requestedLanguage:"en"})).items.length,4);
assert.equal(logs.filter(x=>x.includes('"source":"comick"')).length,0);
assert.throws(()=>createEightSourceResearch({...existing,comick:{}}),/duplicate research source/);
let details=0;
const comick=createComickCatalogAdapter(async(method,route)=>{
  if(route==="/v1.0/search/")return Array.from({length:12},(_,i)=>({hid:"h"+i,title:"Fixture"}));
  details++;
  const hid=route.split("/").at(-1);
  return {comic:{hid,title:"Fixture",slug:"slug"+hid,md_titles:[]},authors:[]};
});
const found=await comick.lookup({titles:["Fixture"],requestedLanguage:"en"});
assert.equal(found.items.length,12);
assert.equal(details,3);
assert.equal(found.items.filter(x=>x.detailOutcome==="BUDGET_EXHAUSTED").length,9);
console.log("MANGAALL_PARTIAL_RESEARCH_REGISTRY=PASS");
