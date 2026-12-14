import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";

export async function runEntrypointFixtures(reading, manifest, {packaged=false}={}) {
  let checks=0;
  const check=(condition,message)=>{assert.ok(condition,message);checks++};
  const work="a".repeat(24), chapter="b".repeat(24), paid="c".repeat(24);
  const events=[],requests=[];
  globalThis.tsuzuki={
    log:{info:line=>{if(line.startsWith("mangaall_router_v1:"))events.push(JSON.parse(line.slice("mangaall_router_v1:".length)))}},
    http:{request:async(method,url,headers,body)=>{
      requests.push({method,url});
      if(!url.startsWith("https://official-website-api.webcomicsapp.com/api/web/v4/book/"))
        return JSON.stringify({statusCode:403,body:""});
      const h=JSON.parse(headers),b=JSON.parse(body);
      check(method==="POST"&&h.lang==="6"&&!h.Token,"public Portuguese lane");
      const route=url.split("/book/")[1];
      let data;
      if(route==="search")data={list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
      else if(route==="info")data={book_id:work,name:"Fixture",author:"Independent Author"};
      else if(route==="chapter/list")data={list:[
        {chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false,update_time:1700000000000},
        {chapter_id:paid,index:2,name:"Chapter 2",is_pay:true,update_time:1700000000000},
      ],pagination:{next:false}};
      else if(route==="chapter/detail"){
        check(b.book_id===work&&b.chapter_id===chapter,"exact selected free episode");
        data={base_url:"https://img.mangaina.com/",images:[{url:"page-1.webp"},{url:"page-2.webp"}]};
      }else throw Error("unexpected fixture endpoint");
      return JSON.stringify({statusCode:200,body:JSON.stringify({code:1000,data})});
    }}
  };
  try {
    const code16=[16,17,18].includes(manifest.version.code);
    const versionName=manifest.version.code===18?"0.7.5":manifest.version.code===17?"0.7.4":"0.7.3";
    if(code16){
      check(["development","release"].includes(manifest.publication),"explicit code16 publication");
      check(manifest.version.name===versionName+(manifest.publication==="development"?"-dev":""),"exact code16 identity");
    }else{
      check(manifest.version.code===15&&manifest.version.name==="0.7.2","exact unsigned code15 candidate identity");
      check(packaged?!Object.hasOwn(manifest,"publication"):manifest.publication==="release","legacy publication contract");
    }
    check(manifest.permissions.network.origins.includes("https://official-website-api.webcomicsapp.com"),"API grant");
    check(manifest.permissions.network.origins.includes("https://*.mangaina.com"),"image grant");
    const result=await reading.lookup({titles:["Fixture"],requestedLanguage:"pt",coverageEvidenceVersion:1,editorialEvidenceVersion:1});
    for(const source of ["comick","comikey"]){
      check(events.some(e=>e.source===source&&e.stage==="lookup"&&e.outcome==="not_reading_ready"),"explicit absent source evidence: "+source);
      check(!events.some(e=>e.source===source&&e.outcome==="started"),"no false invocation: "+source);
      check(!result.items.some(item=>item.externalWorkId.startsWith(source+":")),"no false reading candidate: "+source);
    }
    if(code16){
      for(const source of ["kagane","onisaga"]){
        check(!events.some(e=>e.source===source&&e.outcome==="started"),"parked source never invoked: "+source);
        check(!result.items.some(item=>item.externalWorkId.startsWith(source+":")),"no parked reading candidate: "+source);
      }
      check(!requests.some(r=>/kagane\.moe|kstatic\.to|onisaga\.com/.test(r.url)),"no parked origin traffic");
    }else{
      check(events.some(e=>e.source==="kagane"&&e.stage==="lookup"&&e.outcome==="started"),"Kagane active in code15");
      check(!events.some(e=>e.source==="kagane"&&e.outcome==="not_reading_ready"),"Kagane is not catalog-only in code15");
    }
    const hit=result.items.find(item=>item.externalWorkId==="webcomics:"+work);
    check(hit?.coverageObservedCount===1&&hit.authors?.[0]==="Independent Author","Webcomics survives other-source failures");
    check(events.some(e=>e.source==="webcomics"&&e.stage==="lookup"&&e.outcome==="published"),"lookup telemetry");
    const binding={providerId:"app.tsuzuki.mangaall",externalWorkId:hit.externalWorkId,facetId:"pt"};
    const inventory=await reading.chapters({binding});
    check(inventory.items.length===1&&inventory.nextCursor===null,"free terminal inventory");
    const delivery=await reading.pages({binding,providerChapterId:inventory.items[0].providerChapterId});
    check(delivery.type==="page_list"&&delivery.pages.length===2,"native page delivery envelope");
    check(events.some(e=>e.source==="webcomics"&&e.stage==="pages"&&e.published===2),"page telemetry");
    await assert.rejects(()=>reading.pages({binding,providerChapterId:"webcomics:"+work+":"+paid}),/not available/);checks++;
    await assert.rejects(()=>reading.chapters({binding:{...binding,facetId:"pt-br"}}),/unsupported language/);checks++;
    await assert.rejects(()=>reading.chapters({binding:{...binding,externalWorkId:"comikey:br:430:fixture"}}),/unknown source/);checks++;
    check(requests.filter(r=>r.url.includes("/chapter/detail")).length===1,"locked episode never reaches delivery request");
    return checks;
  } finally {delete globalThis.tsuzuki;}
}

const root=process.argv[2]??"providers/mangaall";
const manifest=JSON.parse(fs.readFileSync(path.join(root,"manifest.json"),"utf8"));
const actual=(await import(pathToFileURL(path.resolve(root,"main.js")).href)).default;
// Legacy archives omit source publication metadata; code16 carries it explicitly.
const sourceManifest=JSON.parse(fs.readFileSync("providers/mangaall/manifest.json","utf8"));
assert.deepEqual(sourceManifest.version,manifest.version);
if([16,17,18].includes(sourceManifest.version.code)) assert.equal(manifest.publication,sourceManifest.publication);
else assert.equal(sourceManifest.publication,"release");
const packaged=path.resolve(root)!==path.resolve("providers/mangaall");
console.log("MANGAALL_DEVELOPMENT_ENTRYPOINT="+await runEntrypointFixtures(actual.reading,manifest,{packaged}));
