import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2]??"providers/mangaall";
const {createComickPublicSearch,parseComickSearchObservation,createComickPublicSearchResearch}=await import(
  pathToFileURL(path.resolve(root,"modules/sources/comick/public-search.js")).href);
const requests=[];
const mock=async(...args)=>{
  requests.push(args);
  return JSON.stringify({statusCode:200,body:JSON.stringify([{hid:"fixture-1",title:"Fixture"}])});
};
const search=createComickPublicSearch(mock);
const result=await search(" A & B ");
assert.equal(requests.length,1);
assert.equal(requests[0][0],"GET");
const url=new URL(requests[0][1]);
assert.equal(url.origin,"https://api.comick.dev");
assert.equal(url.pathname,"/v1.0/search");
assert.equal(url.searchParams.get("q"),"A & B");
assert.equal(url.searchParams.get("media_type"),"manga");
assert(!Object.keys(JSON.parse(requests[0][2])).some(x=>/cookie|authorization/i.test(x)));
assert.equal(requests[0][3],undefined);
assert.deepEqual(parseComickSearchObservation(result).items,[{externalWorkId:"comick:fixture-1",title:"Fixture",language:null}]);
assert.equal(parseComickSearchObservation(result).readerEligible,false);
assert.equal(parseComickSearchObservation(result,1).bounded,true);
assert.throws(()=>parseComickSearchObservation([...result,...result]),/invalid API response/);
assert.throws(()=>parseComickSearchObservation({items:result}),/invalid API response/);
await assert.rejects(search("Fixture",11),/invalid API request/);
let blocked=0;
const restricted=createComickPublicSearch(async()=>{blocked++;return JSON.stringify({statusCode:403,body:""});});
await assert.rejects(restricted("Fixture"),e=>e.httpStatus===403);
assert.equal(blocked,1);
const redirect=createComickPublicSearch(async()=>JSON.stringify({statusCode:302,body:""}));
await assert.rejects(redirect("Fixture"),e=>e.httpStatus===302);
const research=createComickPublicSearchResearch(mock);
const observation=await research.observe({titles:["Fixture"],requestedLanguage:"pt-br"});
assert.equal(observation.verified,false);
assert.equal(observation.items[0].language,null);
await assert.rejects(research.observe({titles:["Fixture"],requestedLanguage:"pt-br",cursor:"fake"}),/invalid API request/);
assert.equal(typeof research.pages,"undefined");

const {createComickCatalogAdapter,createComickCatalogHttpTransport}=await import(
  pathToFileURL(path.resolve(root,"modules/sources/comick/catalog.js")).href);
const previousHost=globalThis.tsuzuki;
const calls=[];
let status=200;
try {
  globalThis.tsuzuki={http:{request:async(method,url,headers)=>{
    calls.push({method,url,headers:JSON.parse(headers)});
    const route=new URL(url).pathname;
    const payload=route==="/v1.0/search"?[{hid:"fixture",title:"Fixture"}]:
      route.endsWith("/chapters")?{total:1,chapters:[{hid:"chapter1",lang:"pt-br",chap:"1",comic_hid:"fixture"}]}:
      {comic:{hid:"fixture",slug:"fixture",title:"Fixture"},authors:[{name:"Creator"}]};
    return JSON.stringify({statusCode:status,body:JSON.stringify(payload)});
  }}};
  const adapter=createComickCatalogAdapter();
  const result=await adapter.lookup({titles:["Fixture"],requestedLanguage:"pt-br"});
  assert.deepEqual(result.items[0].authors,["Creator"]);
  const chapterPage=await adapter.chapters({binding:{externalWorkId:"comick:fixture",facetId:"pt-br"}});
  assert.equal(chapterPage.items.length,1);
  assert.equal(chapterPage.nextCursor,null);
  assert.equal(calls.length,3);
  assert(calls.every(call=>new URL(call.url).origin==="https://api.comick.dev"));
  assert.equal(new URL(calls[0].url).searchParams.get("media_type"),"manga");
  status=403;
  await assert.rejects(adapter.lookup({titles:["Fixture"],requestedLanguage:"pt-br"}),/HTTP 403/);
  assert.equal(calls.length,4,"no retry of a refused request");
  const transport=createComickCatalogHttpTransport();
  await assert.rejects(transport("POST","/v1.0/search"),/unsupported method/);
  await assert.rejects(transport("GET","/v1.0/comic/../secret"),/unsupported endpoint/);
  assert.equal(calls.length,4);
} finally {
  globalThis.tsuzuki=previousHost;
}

console.log("MANGAALL_COMICK_PUBLIC_SEARCH=PASS");
