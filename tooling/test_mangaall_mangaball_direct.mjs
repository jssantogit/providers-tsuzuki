import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2]??"providers/mangaall";
const {createMangaBallDirectAdapter}=await import(pathToFileURL(path.join(root,"modules/sources/mangaball/main.js")).href);
let blocked=false, wrongLanguage=false, foreign=false, missingIdentity=false, duplicate=false;
const calls=[];
const adapter=createMangaBallDirectAdapter(async(method,route,query,body)=>{
  calls.push({method,route,query,body});
  if(blocked)throw Object.assign(Error("MangaAll HTTP 403"),{httpStatus:403});
  if(route.endsWith("search-advanced"))return {data:[{id:"work",name:"Fixture"}],pagination:{page:1,total_pages:1}};
  if(route.includes("/title/detail/"))return {data:{id:"work",name:"Fixture",author:[{name:"Writer"}]}};
  if(route.endsWith("chapter-listing-by-title-id"))return {ALL_CHAPTERS:[{number_float:1,translations:["en","pt-br","pt-pt","es"].map(language=>({id:"c-"+language,language,title_id:"work",group:{name:"Group "+language}}))}]};
  assert.equal(route,"/api/v1/chapter-detail");
  const chapter=Object.fromEntries(query).chapter_id;
  const language=chapter.slice(2);
  const first=foreign?"https://foreign.invalid/page.webp":"/storage/one.webp";
  const pages=[first,duplicate?first:"/storage/two.webp"];
  return {data:{chapter:{...(missingIdentity?{}:{id:chapter,title_id:"work",language:wrongLanguage?"fr":language}),pages}}};
});
for(const language of ["en","pt-br","pt","es"]){
  const found=await adapter.lookup({titles:["Fixture"],requestedLanguage:language,diagnosticsVersion:1,editorialEvidenceVersion:1,coverageEvidenceVersion:1});
  assert.deepEqual(found.items[0].authors,["Writer"]);
  assert.equal(found.items[0].coverageObservedCount,1);
  const binding={externalWorkId:"mangaball:work",facetId:language};
  const chapter=(await adapter.chapters({binding})).items[0];
  assert.equal(chapter.language,language);
  assert.equal(chapter.rawNumber,1);
  assert.equal((await adapter.pages({binding,providerChapterId:chapter.providerChapterId})).pages.length,2);
}
const binding={externalWorkId:"mangaball:work",facetId:"pt-br"},providerChapterId="mangaball:c-pt-br";
wrongLanguage=true;
await assert.rejects(adapter.pages({binding,providerChapterId}),/language mismatch/);
wrongLanguage=false;foreign=true;
await assert.rejects(adapter.pages({binding,providerChapterId}),/untrusted image origin/);
foreign=false;duplicate=true;
await assert.rejects(adapter.pages({binding,providerChapterId}),/duplicate page/);
duplicate=false;missingIdentity=true;
assert.equal((await adapter.pages({binding,providerChapterId})).pages.length,2);
await assert.rejects(adapter.pages({binding,providerChapterId:"mangaball:unknown"}),/work or language mismatch/);
blocked=true;const before=calls.length;
await assert.rejects(adapter.lookup({titles:["Fixture"],requestedLanguage:"en"}),e=>e.httpStatus===403);
assert.equal(calls.length,before+1);
delete globalThis.tsuzuki;
const originCalls=[];
globalThis.tsuzuki={http:{async request(method,url,headers){
  originCalls.push({method,url,headers:JSON.parse(headers)});
  const data=new URL(url).pathname.endsWith("/search-advanced")
    ? {code:200,data:[{id:"work",name:"Fixture"}],pagination:{page:1,total_pages:1}}
    : {code:200,data:{id:"work",name:"Fixture",author:[{name:"Writer"}]}};
  return JSON.stringify({statusCode:200,body:JSON.stringify(data)});
}}};
const official=createMangaBallDirectAdapter();
await official.lookup({titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:1,editorialEvidenceVersion:1});
assert.equal(new URL(originCalls[0].url).hostname,"mangaball.net");
assert.equal(originCalls[0].headers.Origin,"https://mangaball.net");
assert.ok(originCalls[0].headers.Referer.startsWith("https://mangaball.net/"));
delete globalThis.tsuzuki;
const recoveryCalls=[];
const recovery=createMangaBallDirectAdapter(async(method,route,query,body)=>{
  recoveryCalls.push({method,route,body});
  if(route.endsWith("search-advanced"))return {data:[
    {id:"unrelated",name:"Another title"},
    {id:"failed",name:"Fixture"},
    {id:"good",name:"Fixture"},
  ],pagination:{page:1,total_pages:1}};
  if(route.endsWith("/failed"))throw Object.assign(Error("MangaAll HTTP 400"),{httpStatus:400});
  if(route.endsWith("/good"))return {data:{id:"good",name:"Localized fixture",author:[{name:"Writer"}]}};
  if(route.endsWith("chapter-listing-by-title-id"))return {ALL_CHAPTERS:[
    {number_float:1,translations:[{id:"chapter",language:"en",title_id:"good"}]}
  ]};
  throw Error("unexpected route "+route);
});
const recovered=await recovery.lookup({titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2,
  editorialEvidenceVersion:1,coverageEvidenceVersion:1});
assert.deepEqual(recovered.items.map(x=>x.externalWorkId),["mangaball:failed","mangaball:good","mangaball:unrelated"]);
assert.equal(recovered.items[0].detailHttpStatus,400);
assert.equal(recovered.items[0].detailOutcome,"DETAIL_FAILED");
assert.equal(recovered.items[0].authors,undefined);
assert.deepEqual(recovered.items[1].aliases,["Fixture"]);
assert.equal(recovered.items[1].coverageObservedCount,1);
assert.equal(recoveryCalls.filter(x=>x.route.endsWith("/failed")).length,1);
// Replay the physical smoke sequence: search 200, detail 200, inventory 400.
// Coverage failure must not erase a separately attested title and author.
const inventoryCalls=[];
globalThis.tsuzuki={http:{async request(method,url,headers,body){
  const route=new URL(url).pathname;
  inventoryCalls.push({method,route,headers:JSON.parse(headers),body});
  if(route.endsWith("/search-advanced"))return JSON.stringify({statusCode:200,body:JSON.stringify({
    data:[{id:"work",name:"Fixture"}],pagination:{page:1,total_pages:1}
  })});
  if(route.endsWith("/title/detail/work"))return JSON.stringify({statusCode:200,body:JSON.stringify({
    data:{id:"work",name:"Fixture",author:[{name:"Writer"}]}
  })});
  assert.equal(route,"/api/v1/chapter/chapter-listing-by-title-id");
  assert.equal(method,"POST");
  assert.equal(JSON.parse(headers)["Content-Type"],"application/json");
  assert.deepEqual(JSON.parse(body),{title_id:"work"});
  return JSON.stringify({statusCode:400,body:"{}"});
}}};
const coverageFailed=await createMangaBallDirectAdapter().lookup({
  titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:1,
  editorialEvidenceVersion:1,coverageEvidenceVersion:1
});
assert.deepEqual(inventoryCalls.map(x=>x.method),["GET","GET","POST"]);
assert.equal(coverageFailed.items.length,1);
assert.equal(coverageFailed.items[0].externalWorkId,"mangaball:work");
assert.deepEqual(coverageFailed.items[0].authors,["Writer"]);
assert.equal(coverageFailed.items[0].detailOutcome,"VERIFIED_NO_ALIASES");
assert.equal(coverageFailed.items[0].coverageOutcome,"FAILED");
assert.equal(coverageFailed.items[0].coverageObservedCount,undefined);
delete globalThis.tsuzuki;
// Non-HTTP bridge rejection is not an HTTP status or proof of empty coverage.
for (const message of ["Provider HTTP text response exceeds the size limit", "Provider HTTP request failed", "Provider HTTP broker is closed"]) {
  const transportCalls=[];
  const transport=createMangaBallDirectAdapter(async(method,route,query,body)=>{
    transportCalls.push(route);
    if(route.endsWith("search-advanced"))return {data:[{id:"work",name:"Fixture"}],pagination:{page:1,total_pages:1}};
    if(route.endsWith("/work"))return {data:{id:"work",name:"Fixture",author:[{name:"Writer"}]}};
    throw Error(message);
  });
  const partial=await transport.lookup({titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2,
    editorialEvidenceVersion:1,coverageEvidenceVersion:1});
  assert.deepEqual(partial.items[0].authors,["Writer"]);
  assert.equal(partial.items[0].detailOutcome,"VERIFIED_NO_ALIASES");
  assert.equal(partial.items[0].coverageOutcome,"FAILED");
  assert.equal(partial.items[0].coverageObservedCount,undefined);
  assert.equal(partial.items[0].coverageHasMore,undefined);
  assert.equal(transportCalls.length,3);
}
for (const badRows of [
  [{id:"wrong",language:"en",title_id:"foreign",number:1}],
  [{id:"duplicate",language:"en",number:1},{id:"duplicate",language:"en",number:2}],
  [{id:"no-language",number:1}],
]) {
  const invalid=createMangaBallDirectAdapter(async(method,route)=>{
    if(route.endsWith("search-advanced"))return {data:[{id:"work",name:"Fixture"}],pagination:{page:1,total_pages:1}};
    if(route.endsWith("/work"))return {data:{id:"work",name:"Fixture",author:[{name:"Writer"}]}};
    return {data:badRows};
  });
  await assert.rejects(invalid.lookup({titles:["Fixture"],requestedLanguage:"en",
    editorialEvidenceVersion:1,coverageEvidenceVersion:1}),/work mismatch|invalid chapter identity|invalid chapter language/);
}
// Unknown detail transport failure preserves search candidates without inventing
// a verified author or firing another enrichment request.
let detailAttempts=0;
const failedDetail=createMangaBallDirectAdapter(async(method,route)=>{
  if(route.endsWith("search-advanced"))return {data:[{id:"one",name:"Fixture"},{id:"two",name:"Fixture"}],
    pagination:{page:1,total_pages:1}};
  detailAttempts++;
  throw Error("Provider HTTP request failed");
});
const detailPartial=await failedDetail.lookup({titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2,
  editorialEvidenceVersion:1,coverageEvidenceVersion:1});
assert.equal(detailAttempts,1);
assert.equal(detailPartial.items.length,2);
assert.ok(detailPartial.items.every(x=>x.detailOutcome==="DETAIL_FAILED"&&x.authors===undefined));
// Creator-less verified detail still gets factual coverage, but not invented authors.
for (const secondHasAuthor of [false,true]) {
  const inventoryIds=[];
  const coverage=createMangaBallDirectAdapter(async(method,route,query,body)=>{
    if(route.endsWith("search-advanced"))return {data:[{id:"one",name:"Fixture"},{id:"two",name:"Fixture"}],
      pagination:{page:1,total_pages:1}};
    if(route.endsWith("/one"))return {data:{id:"one",name:"Fixture"}};
    if(route.endsWith("/two"))return {data:{id:"two",name:"Fixture",author:secondHasAuthor?[{name:"Writer"}]:[]}};
    inventoryIds.push(body.title_id);
    return {data:[{id:"chapter",language:"en",title_id:body.title_id,number:1}]};
  });
  const observed=await coverage.lookup({titles:["Fixture"],requestedLanguage:"en",diagnosticsVersion:2,
    editorialEvidenceVersion:1,coverageEvidenceVersion:1});
  assert.deepEqual(inventoryIds,[secondHasAuthor?"two":"one"]);
  const selected=observed.items[secondHasAuthor?1:0];
  assert.equal(selected.coverageOutcome,"OBSERVED");
  assert.equal(selected.coverageObservedCount,1);
  assert.deepEqual(selected.authors,secondHasAuthor?["Writer"]:[]);
  assert.equal(observed.items[secondHasAuthor?0:1].coverageOutcome,undefined);
}
// Creator fallback is limited to the explicit author field of the same
// native ID after successful detail verification.
for (const [searchAuthor,detailAuthor,expected] of [
  [[{name:"Writer"}],undefined,["Writer"]],
  [[{name:"Writer"}],null,["Writer"]],
  [[{name:"Writer"}],[],[]],
  [[{name:"Writer"}],[{name:"Other"}],[]],
  [[{name:"writer"}],[{name:"Writer"},{name:"Artist"}],["Writer","Artist"]],
  [[{name:"Writer"},{name:""}],undefined,[]],
  [[{name:"Writer"}],"invalid",[]],
  [undefined,[{name:"Writer"}],["Writer"]],
]) {
  const credits=createMangaBallDirectAdapter(async(method,route)=>{
    if(route.endsWith("search-advanced"))return {data:[{id:"work",name:"Fixture",author:searchAuthor}],
      pagination:{page:1,total_pages:1}};
    return {data:{id:"work",name:"Fixture",author:detailAuthor}};
  });
  const result=await credits.lookup({titles:["Fixture"],requestedLanguage:"en",editorialEvidenceVersion:1});
  assert.deepEqual(result.items[0].authors,expected);
}
const foreignDetail=createMangaBallDirectAdapter(async(method,route)=>{
  if(route.endsWith("search-advanced"))return {data:[{id:"work",name:"Fixture",author:[{name:"Writer"}]}],
    pagination:{page:1,total_pages:1}};
  return {data:{id:"foreign",name:"Fixture"}};
});
await assert.rejects(foreignDetail.lookup({titles:["Fixture"],requestedLanguage:"en",editorialEvidenceVersion:1}),
  /invalid API response/);
for (const status of [301,401,403,429]) {
  let attempts=0;
  const refused=createMangaBallDirectAdapter(async()=>{
    attempts++;
    throw Object.assign(Error("MangaAll HTTP "+status),{httpStatus:status});
  });
  for (let index=0;index<2;index++) {
    await assert.rejects(refused.lookup({titles:["Fixture"],requestedLanguage:"en"}),e=>e.httpStatus===status);
  }
  assert.equal(attempts,1);
}
console.log("MANGAALL_MANGABALL_DIRECT=PASS");
