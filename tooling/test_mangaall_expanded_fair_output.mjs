import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root=process.argv[2];
const { createMangaAllReading, EXPERIMENTAL_SOURCE_IDS }=await import(
  pathToFileURL(path.join(root,"modules/router.js")).href);
const events=[];
const title="Fixture";
const sources=EXPERIMENTAL_SOURCE_IDS;
const aliases=Array.from({length:12},(_,i)=>"Alias "+i+" "+("x".repeat(100)));
const adapters=Object.fromEntries(sources.map(source=>[source,{
  async lookup() {
    return {items:Array.from({length:12},(_,i)=>({
      externalWorkId:(source==="mangafire"?"":source+":")+"work"+i,
      title,aliases,
    })),nextCursor:null};
  },
}]));
const router=createMangaAllReading(adapters,sources,event=>events.push(event));
const input={titles:[title],requestedLanguage:"en"};
const first=await router.lookup(input);
assert(first.nextCursor);
assert.equal(new Set(first.items.map(x=>x.externalWorkId.split(":")[0])).size,8);
const seen=new Set(first.items.map(x=>x.externalWorkId));
let cursor=first.nextCursor;
let pages=1;
while(cursor!==null) {
  assert(++pages<=8,"bounded continuation");
  const result=await router.lookup({...input,cursor});
  for(const item of result.items) {
    assert(!seen.has(item.externalWorkId),"duplicate work");
    seen.add(item.externalWorkId);
  }
  cursor=result.nextCursor;
}
assert.equal(seen.size,8*12);
assert.equal(events.filter(x=>x.outcome==="published").reduce((n,x)=>n+x.published,0),96);
assert(events.some(x=>x.outcome==="published"&&x.deferred>0));

const {createMangaAllLookupV2Candidate}=await import(pathToFileURL(path.join(root,"modules/v2-candidate.js")).href);
const audit=await createMangaAllLookupV2Candidate(adapters,sources).lookup({...input,diagnosticsVersion:2});
const counts=audit.sourceStatuses.map(status=>status.observedCandidates);
assert(counts.every(count=>count>0),"every represented source retains observations");
assert(Math.max(...counts)-Math.min(...counts)<=1,"no source monopolizes the diagnostic budget");
assert(audit.sourceStatuses.some(status=>status.observationsTruncated));
assert.equal(audit.lookupComplete,false);
assert(Buffer.byteLength(JSON.stringify(audit),"utf8")<=48*1024);

const detailEvents=[];
const metadata=createMangaAllReading({webcomics:{async lookup(){
  return {items:[
    {externalWorkId:"webcomics:1",title:"Fixture",authors:["Writer"],detailOutcome:"VERIFIED_NO_ALIASES"},
    {externalWorkId:"webcomics:2",title:"Local title",aliases:["Fixture"],detailOutcome:"DETAIL_FAILED"},
    {externalWorkId:"webcomics:3",title:"Fixture Special Edition"},
    {externalWorkId:"webcomics:4",title:"Different work"},
  ],nextCursor:null};
}}},["webcomics"],event=>detailEvents.push(event));
const metadataResult=await metadata.lookup(input);
assert.equal(metadataResult.items.length,3);
const row=detailEvents.find(x=>x.outcome==="received");
assert.deepEqual(
  [row.received,row.matched,row.filtered,row.primaryExact,row.aliasExact,row.qualifiedMatch,
   row.detailVerified,row.detailFailed,row.detailUnverified,row.authorPresent],
  [4,3,1,1,1,1,1,1,1,1]
);
assert(!JSON.stringify(row).includes("Writer")&&!JSON.stringify(row).includes("Fixture"));
console.log("MANGAALL_EXPANDED_FAIR_OUTPUT=PASS");
