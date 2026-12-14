import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2];
import fs from "node:fs";
const manifest=JSON.parse(fs.readFileSync(path.join(root,"manifest.json"),"utf8"));
const code16=[16,17,18].includes(manifest.version.code);
const versionName=manifest.version.code===18?"0.7.5":manifest.version.code===17?"0.7.4":"0.7.3";
assert.deepEqual(manifest.version,code16
  ? {name:versionName+(manifest.publication==="development"?"-dev":""),code:manifest.version.code}
  : {name:"0.7.2",code:15});
assert.equal(manifest.permissions.network.origins.includes("https://mangaball.net"),true);
assert.equal(manifest.permissions.network.origins.includes("https://mangaball.com"),false);
assert.equal(manifest.permissions.network.origins.includes("https://kagane.moe"),!code16);
assert.equal(manifest.permissions.network.origins.includes("https://kstatic.to"),!code16);
if(code16){
  assert.ok(["development","release"].includes(manifest.publication));
  assert.equal(manifest.permissions.network.origins.includes("https://onisaga.com"),false);
  assert.equal(manifest.permissions.network.origins.includes("https://media.onisaga.com"),false);
}
assert.equal(manifest.permissions.network.origins.includes("https://*.poke-black-and-white.net"),true);
assert.equal(manifest.permissions.network.origins.includes("https://*.red-and-blue.net"),true);
assert.equal(manifest.permissions.network.localNetwork,false);
const {default:pkg}=await import(pathToFileURL(path.join(root,"main.js")).href);
const {default:ball,createMangaBallDirectAdapter}=await import(pathToFileURL(path.join(root,"modules/sources/mangaball/main.js")).href);
const reading=ball.reading;
const languages=["en","pt-br","pt","es"];
let facet="en",refused=false,foreign=false,wrongWork=false,foreignImage=false,cdnImage=false,large=false;
const requests=[];
const rows=()=>Array.from({length:large?220:1},(_,i)=>({
  number_float:i+1,translations:languages.map(lang=>({id:"B-"+lang+"-"+i,lang:lang==="pt"?"pt-pt":lang,name:"Fixture"})),
}));
globalThis.tsuzuki={http:{async request(method,raw,headers,body){
  const u=new URL(raw);requests.push({method,u});
  assert.notEqual(u.hostname,"mangaball.com","No request may use the redirecting .com origin");
  if(u.hostname==="mangaball.net") {
    const h=JSON.parse(headers);
    assert.equal(h.Origin,"https://mangaball.net");
    assert.ok(h.Referer.startsWith("https://mangaball.net/"));
  }
  assert.equal(JSON.parse(headers)["User-Agent"].startsWith("Tsuzuki-MangaAll/"),true);
  // Other real adapters intentionally unavailable here. They must not erase Ball.
  if(u.hostname!=="mangaball.net") return JSON.stringify({statusCode:403,body:""});
  if(refused) return JSON.stringify({statusCode:403,body:""});
  let data;
  if(u.pathname==="/api/v1/title/search-advanced") data={code:200,data:[{id:"B123",name:"Fixture"}],pagination:{page:1,total_pages:1}};
  else if(u.pathname==="/api/v1/title/detail/B123") data={code:200,data:{id:"B123",name:"Fixture",alternateName:["Fixture alias"],author:[{name:"Writer"}]}};
  else if(u.pathname==="/api/v1/chapter/chapter-listing-by-title-id"){
    assert.equal(method,"POST");assert.equal(JSON.parse(body).title_id,"B123");
    data={code:200,ALL_CHAPTERS:rows()};
  }else if(u.pathname==="/api/v1/chapter-detail"){
    const id=u.searchParams.get("chapter_id");
    data={code:200,data:{chapter:{id,title_id:wrongWork?"B999":"B123",lang:foreign?"fr":facet==="pt"?"pt-pt":facet,
      pages:[foreignImage?"https://evil.example/storage/a.png":cdnImage?
        "https://img.poke-black-and-white.net/storage/a.png":"https://mangaball.net/storage/a.png"]}}};
  }else throw Error("Unexpected endpoint");
  return JSON.stringify({statusCode:200,body:JSON.stringify(data)});
}}};
for(const language of languages){
  facet=language;
  const input={titles:["Fixture"],requestedLanguage:facet,diagnosticsVersion:1,editorialEvidenceVersion:1,coverageEvidenceVersion:1};
  const lookup=await reading.lookup(input);
  assert.equal(lookup.items[0].detailOutcome,"VERIFIED_WITH_ALIASES");
  assert.deepEqual(lookup.items[0].authors,["Writer"]);
  assert.equal(lookup.items[0].coverageObservedCount,1);
  assert.equal(lookup.items[0].coverageOutcome,"OBSERVED");
  const binding={providerId:"app.tsuzuki.mangaall",externalWorkId:"mangaball:B123",facetId:facet};
  const inv=await pkg.reading.chapters({binding});
  assert.equal(inv.items.length,1);
  const chapter=inv.items[0];
  assert.equal(chapter.language,facet);
  assert.equal(chapter.rawNumber,1);
  const delivery=await pkg.reading.pages({binding,providerChapterId:chapter.providerChapterId});
  assert.equal(delivery.pages.length,1);
  assert.equal(new URL(delivery.pages[0].url).hostname,"mangaball.net");
  assert.equal(delivery.pages[0].headers.Origin,"https://mangaball.net");
  cdnImage=true;
  const cdnDelivery=await pkg.reading.pages({binding,providerChapterId:chapter.providerChapterId});
  assert.equal(new URL(cdnDelivery.pages[0].url).hostname,"img.poke-black-and-white.net");
  assert.equal(new URL(cdnDelivery.pages[0].url).pathname.startsWith("/storage/"),true);
  cdnImage=false;
  foreign=true;await assert.rejects(pkg.reading.pages({binding,providerChapterId:chapter.providerChapterId}),/language mismatch/);foreign=false;
  wrongWork=true;await assert.rejects(pkg.reading.pages({binding,providerChapterId:chapter.providerChapterId}),/work mismatch/);wrongWork=false;
  foreignImage=true;await assert.rejects(pkg.reading.pages({binding,providerChapterId:chapter.providerChapterId}),/untrusted image origin/);foreignImage=false;
  const before=requests.length;
  await assert.rejects(pkg.reading.pages({binding,providerChapterId:"mangadex:abc"}),/source mismatch/);
  assert.equal(requests.length,before);
  large=true;
  const first=await pkg.reading.chapters({binding});
  assert.ok(first.nextCursor);assert.equal(first.items.length,100);
  const second=await pkg.reading.chapters({binding,cursor:first.nextCursor});
  assert.equal(second.items.length,100);
  const last=await pkg.reading.chapters({binding,cursor:second.nextCursor});
  assert.equal(last.items.length,20);assert.equal(last.nextCursor,null);
  assert.equal(new Set([...first.items,...second.items,...last.items].map(x=>x.providerChapterId)).size,220);
  const previous=requests.length;
  await assert.rejects(pkg.reading.chapters({binding:{...binding,facetId:facet==="en"?"pt":"en"},cursor:first.nextCursor}),/invalid cursor/);
  assert.equal(requests.length,previous);
  large=false;
  await assert.rejects(pkg.reading.chapters({binding,cursor:first.nextCursor}),/inventory changed/);
}
refused=true;
const previous=requests.length;
await assert.rejects(reading.lookup({titles:["Fixture"],requestedLanguage:"en"}),/HTTP 403/);
assert.equal(requests.length,previous+1);
const afterDenied=requests.length;
await assert.rejects(reading.lookup({titles:["Fixture"],requestedLanguage:"en"}),/HTTP 403/);
assert.equal(requests.length,afterDenied,"a terminal 403 must suppress later HTTP requests");

let redirectRequests=0;
const redirected=createMangaBallDirectAdapter(async()=>{
  redirectRequests++;
  const error=new Error("MangaAll HTTP 301");
  error.httpStatus=301;
  throw error;
});
await assert.rejects(redirected.lookup({titles:["Fixture"],requestedLanguage:"en"}),/HTTP 301/);
const afterRedirect=redirectRequests;
await assert.rejects(redirected.lookup({titles:["Fixture"],requestedLanguage:"en"}),/HTTP 301/);
assert.equal(redirectRequests,afterRedirect,"a blocked redirect must not be retried");
console.log("MANGAALL_CODE14_BALL=PASS|facets=4|details=PASS|coverage=PASS|chapters=PASS|pages=PASS|wrong_work_and_facet=DENIED|pagination=PASS|terminal_301_403=CIRCUIT_OPEN|OFFLINE_ONLY");
