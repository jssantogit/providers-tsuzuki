import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root=process.argv[2];
const {withRouterTelemetry}=await import(pathToFileURL(path.join(root,"modules/router-telemetry.js")).href);
const messages=[];
const wrapped=withRouterTelemetry(observe=>({
  async lookup(input) {
    await observe({stage:"lookup",source:"kagane",language:input.requestedLanguage,outcome:"started"});
    await Promise.resolve();
    await observe({stage:"lookup",source:"kagane",language:input.requestedLanguage,outcome:"received",received:1});
    return {items:[input.requestedLanguage],nextCursor:null};
  },
  async chapters(){throw Error("failed")},
}),async line=>{messages.push(line);if(messages.length===1)throw Error("log sink failure")});
const values=await Promise.all([wrapped.lookup({requestedLanguage:"en"}),wrapped.lookup({requestedLanguage:"pt-br"})]);
assert.deepEqual(values.map(v=>v.items),[["en"],["pt-br"]]);
assert.equal(messages.length,4);
assert(messages.every(x=>x.startsWith("mangaall_router_v1:")&&x.length<1024));
const decoded=messages.map(x=>JSON.parse(x.slice("mangaall_router_v1:".length)));
assert.equal(decoded.filter(x=>x.language==="en").length,2);
assert.equal(decoded.filter(x=>x.language==="pt-br").length,2);
await assert.rejects(wrapped.chapters({}),/failed/);
const beforeNetwork=[];
let release;
const blocked=new Promise(resolve=>{release=resolve});
const active=withRouterTelemetry(observe=>({
  async lookup(){
    await observe({stage:"lookup",source:"mangaball",outcome:"started"});
    assert.equal(beforeNetwork.length,1);
    await blocked;
    await observe({stage:"lookup",source:"mangaball",outcome:"received",received:0});
    return {items:[],nextCursor:null};
  },
}),async line=>beforeNetwork.push(line));
const running=active.lookup({});
await Promise.resolve();
await Promise.resolve();
assert.equal(beforeNetwork.length,1);
release();
await running;
assert.equal(beforeNetwork.length,2);
// Real router, synthetic public metadata; rejected rows cannot become candidates.
const {createMangaAllReading}=await import(pathToFileURL(path.join(root,"modules/router.js")).href);
const audit=[];
const rows=[
  {externalWorkId:"webcomics:1",title:"Example Work",detailOutcome:"VERIFIED_NO_ALIASES"},
  {externalWorkId:"webcomics:2",title:"Different Work",aliases:["Other"],detailOutcome:"VERIFIED_WITH_ALIASES"},
  {externalWorkId:"webcomics:3",title:"Example Work Extra",detailOutcome:"DETAIL_FAILED"},
  {externalWorkId:"webcomics:4",title:"Unrelated"},
];
const router=createMangaAllReading({webcomics:{async lookup(){return {items:rows,nextCursor:null}}}},
  ["webcomics"],event=>audit.push(event));
const result=await router.lookup({titles:["Example Work"],requestedLanguage:"en"});
assert.deepEqual(result.items.map(row=>row.externalWorkId),["webcomics:1"]);
const received=audit.find(row=>row.outcome==="received");
assert.equal(received.received,4);
assert.equal(received.matched,1);
assert.equal(received.filtered,3);
assert.equal(received.rejectedDetailVerified,1);
assert.equal(received.rejectedDetailFailed,1);
assert.equal(received.rejectedDetailUnverified,1);
assert.equal(received.rejectedAliasPresent,1);

// The rejection partition explains near-misses without relaxing the exact gate.
const titleAudit=[];
const titleRows=[
  {externalWorkId:"webcomics:10",title:"Monster Hunter",detailOutcome:"VERIFIED_NO_ALIASES"},
  {externalWorkId:"webcomics:11",title:"Monster Hunter X",detailOutcome:"VERIFIED_WITH_ALIASES"},
  {externalWorkId:"webcomics:12",title:"The Monster Hunter",detailOutcome:"DETAIL_FAILED"},
  {externalWorkId:"webcomics:13",title:"Monster Legends",detailOutcome:"DETAIL_FAILED"},
  {externalWorkId:"webcomics:14",title:"",aliases:[],detailOutcome:"DETAIL_FAILED"},
  {externalWorkId:"webcomics:15",title:"The Beast",detailOutcome:"DETAIL_FAILED"},
];
const titleRouter=createMangaAllReading({webcomics:{async lookup(){return {items:titleRows,nextCursor:null}}}},
  ["webcomics"],event=>titleAudit.push(event));
const titleResult=await titleRouter.lookup({titles:["Monster Hunter"],requestedLanguage:"en"});
assert.deepEqual(titleResult.items.map(row=>row.externalWorkId),["webcomics:10"]);
const titleReceived=titleAudit.find(row=>row.outcome==="received");
assert.equal(titleReceived.received,6);
assert.equal(titleReceived.matched,1);
assert.equal(titleReceived.filtered,5);
assert.equal(titleReceived.rejectedPrefixUnqualified,1);
assert.equal(titleReceived.rejectedContainsNotPrefix,1);
assert.equal(titleReceived.rejectedTokenOverlapOnly,1);
assert.equal(titleReceived.rejectedNoUsableTitle,1);
assert.equal(titleReceived.rejectedNoTokenOverlap,1);
// Diagnostic title samples are separate from V1 results, and the router
// derives the reason from the same predicate used for actual filtering.
const sampleEvents=[];
const sampleRouter=createMangaAllReading({webcomics:{async lookup(request){
  if(request.observeTitleSample) {
    await request.observeTitleSample({kind:"query",query:"Monster Hunter",page:1,variants:["Monster Hunter","Alias"]});
    await request.observeTitleSample({kind:"candidate",page:1,rank:1,searchTitle:"Monster Legends",
      detailTitle:null,searchFields:null,detailFields:null,detailOutcome:"NOT_QUERIED"},titleRows[3]);
  }
  return {items:titleRows,nextCursor:null};
}}},["webcomics"],event=>sampleEvents.push(event));
const sampleResult=await sampleRouter.lookup({titles:["Monster Hunter"],requestedLanguage:"en",titleSamples:true});
assert.deepEqual(sampleResult,titleResult);
const sampleRecords=sampleEvents.filter(x=>x.outcome==="title_sample");
assert.equal(sampleRecords.length,2);
assert.equal(sampleRecords[0].queryTitle,"Monster Hunter");
assert.equal(sampleRecords[1].titleMatchReason,"rejectedTokenOverlapOnly");
assert.equal(sampleRecords[1].searchTitle,"Monster Legends");
sampleEvents.length=0;
await sampleRouter.lookup({titles:["Monster Hunter"],requestedLanguage:"en"});
assert.equal(sampleEvents.filter(x=>x.outcome==="title_sample").length,0);
// Refusal metadata is not a raw route or a new attempt.
for(const [source,operation,expected] of [
  ["kagane","SEARCH","SEARCH"],["onisaga","CHAPTER_SELECTION","CHAPTER_SELECTION"],
  ["kagane","CHAPTER_SELECTION",undefined],["webcomics","SEARCH",undefined],
  ["onisaga","https://secret.test",undefined],
]) {
  const events=[];
  const failing=createMangaAllReading({[source]:{async lookup(){
    throw Object.assign(Error("MangaAll HTTP 403"),{httpStatus:403,sourceHttpOperation:operation});
  }}},[source],event=>events.push(event));
  const result=await failing.lookup({titles:["Example Work"],requestedLanguage:"en"});
  assert.equal(result.lookupHttpStatus,403);
  assert.equal(events.find(e=>e.outcome==="failed").sourceHttpOperation,expected);
}
console.log("MANGAALL_ROUTER_TELEMETRY=PASS");
