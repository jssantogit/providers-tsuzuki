// Read-only one-shot diagnostics. No signed requests, credentials, challenges,
// images, retries, redirects or raw response bodies in logs.
import {createWebtoonAdapter} from "../providers/mangaall/modules/sources/webtoon/reading.js";
import {createWebcomicsAdapter} from "../providers/mangaall/modules/sources/webcomics/reading.js";
import * as dot from "../providers/mangaall/modules/sources/mangadot/modules/mangadot.js";
const limits={mangafire:2,webtoon:4,webcomics:6,mangadot:8};
const count={},stopped=new Set();
const origins={mangafire:"https://mangafire.to",webtoon:"https://www.webtoons.com",webcomics:"https://official-website-api.webcomicsapp.com",mangadot:"https://mangadot.net"};
const report=(source,operation,data)=>console.log("SOURCE_PROBE|"+JSON.stringify({source,operation,...data}));
function deny(status){return [401,403,429].includes(status);}
async function request(source,operation,url,method="GET",headers={},body,read=true){
  const u=new URL(url);
  if(u.origin!==origins[source]||stopped.has(source)|| (count[source]??0)>=limits[source])throw Error("STOPPED_OR_BUDGET");
  count[source]=(count[source]??0)+1;
  let response;
  try{
    response=await fetch(u,{method,headers:{...headers,"User-Agent":"Tsuzuki-MangaAll diagnostic (+https://github.com/jssantogit/providers-tsuzuki)"},body,redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(8000)});
  }catch{report(source,operation,{status:null,outcome:"TRANSPORT"});stopped.add(source);throw Error("TRANSPORT");}
  const status=response.status;
  const type=(response.headers.get("content-type")??"").split(";")[0].trim().toLowerCase();
  const media=type==="text/html"?"HTML":type==="application/json"||type.endsWith("+json")?"JSON":type==="application/octet-stream"?"BINARY":"OTHER";
  const challenge=response.headers.get("cf-mitigated")==="challenge";
  report(source,operation,{status,media,challenge});
  if(deny(status)||challenge||status>=300&&status<400){stopped.add(source);await response.body?.cancel();const e=Error("STOPPED");e.httpStatus=status;throw e;}
  if(status!==200||!read){await response.body?.cancel();return {statusCode:status,body:""};}
  const reader=response.body.getReader();let bytes=0,parts=[];
  try{
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>192*1024){await reader.cancel();throw Error("BODY_BUDGET");}parts.push(value);}
  }finally{reader.releaseLock();}
  const text=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts));
  return {statusCode:status,body:text};
}
function summarize(items){
  return {rows:items.length,numbered:items.filter(x=>Number.isFinite(x.rawNumber)).length,
    unidentifiedLanguage:items.filter(x=>x.language==null).length,
    duplicateNumbers:items.filter(x=>Number.isFinite(x.rawNumber)).length-new Set(items.filter(x=>Number.isFinite(x.rawNumber)).map(x=>x.rawNumber)).size};
}
async function step(source,name,fn){
  try{const out=await fn();report(source,name,{outcome:"OK",...out});}
  catch(e){report(source,name,{outcome:"FAILED",httpStatus:Number.isInteger(e?.httpStatus)?e.httpStatus:null,error:stopped.has(source)?"STOPPED":e?.message==="BODY_BUDGET"?"BODY_BUDGET":"ADAPTER_REJECTED"});}
}
await Promise.all([
  (async()=>{
    const source="mangafire";
    await step(source,"homepage",()=>request(source,"HOME",origins[source]+"/","GET",{Accept:"text/html"},undefined,false).then(()=>({})));
    if(!stopped.has(source))await step(source,"public_v2",()=>request(source,"UNSIGNED_V2_SEARCH",origins[source]+"/api/v2/titles?keyword=The%20Fable&page=1&limit=20","GET",{Accept:"application/json"},undefined,false).then(()=>({})));
  })(),
  (async()=>{
    const source="webtoon";
    const adapter=createWebtoonAdapter(async url=>{
      const op=new URL(url).pathname.endsWith("/search")?"SEARCH":"INVENTORY";
      const res=await request(source,op,url,"GET",{Accept:"text/html"});
      if(res.statusCode!==200)throw Error("HTTP");
      if(op==="SEARCH"){
        // Counts only: distinguish absent search-result containers from invalid list markup.
        report(source,"SEARCH_SHAPE",{knownMarkers:/webtoon_list|search_result|search_none|no_result/i.test(res.body),workLinks:(res.body.match(/\/list\?title_no=/g)??[]).length,bytes:Buffer.byteLength(res.body)});
      }
      return res.body;
    });
    await step(source,"lookup",async()=>{
      const found=await adapter.lookup({titles:["The Makeup Remover"],requestedLanguage:"en",coverageEvidenceVersion:1});
      return {rows:found.items.length,verified:found.items.filter(x=>x.detailOutcome?.startsWith("VERIFIED")).length,coverage:found.items.map(x=>x.coverageOutcome??"UNKNOWN")};
    });
  })(),
  (async()=>{
    const source="webcomics";
    const adapter=createWebcomicsAdapter(async(route,facet,body)=>{
      const res=await request(source,route,origins[source]+"/api/web/v4/book/"+route,"POST",{Accept:"application/json","Content-Type":"application/json",Origin:"https://webcomicsapp.com",Referer:"https://webcomicsapp.com/",lang:"0"},JSON.stringify(body));
      if(res.statusCode!==200)throw Error("HTTP");
      const j=JSON.parse(res.body);
      if(j.code!==1000||!j.data)throw Error("API");
      if(route==="chapter/list"&&Array.isArray(j.data.list)){
        report(source,"INVENTORY_SHAPE",{rows:j.data.list.length,free:j.data.list.filter(x=>x.is_pay===false).length,missingPay:j.data.list.filter(x=>typeof x.is_pay!=="boolean").length,invalidIndex:j.data.list.filter(x=>!Number.isSafeInteger(x.index)).length});
      }
      return j.data;
    });
    await step(source,"lookup",async()=>{
      const found=await adapter.lookup({titles:["Spirit Sword Mountain"],requestedLanguage:"en",coverageEvidenceVersion:1});
      return {rows:found.items.length,verified:found.items.filter(x=>x.detailOutcome?.startsWith("VERIFIED")).length,coverage:found.items.filter(x=>x.coverageOutcome).map(x=>x.coverageOutcome)};
    });
  })(),
  (async()=>{
    const source="mangadot";
    globalThis.tsuzuki={http:{request:async(method,url,headers,body)=>{
      const pathname=new URL(url).pathname;
      if(!/^\/api\/search$|^\/api\/manga\/[1-9][0-9]{0,15}\/chapters\/list$/.test(pathname))throw Error("ROUTE");
      return JSON.stringify(await request(source,pathname==="/api/search"?"SEARCH":"INVENTORY",url,method,JSON.parse(headers),body));
    }}};
    for(const title of ["The Fable","A Business Proposal"]){
      if(stopped.has(source))break;
      await step(source,title,async()=>{
        const found=await dot.lookup({titles:[title],requestedLanguage:"en"});
        const exact=found.items.filter(x=>x.title.trim().toLowerCase()===title.toLowerCase());
        const inventory=[];
        for(const work of exact.slice(0,2)){
          const rows=await dot.chapters({binding:{externalWorkId:work.externalWorkId,facetId:"en"}});
          inventory.push(summarize(rows.items));
        }
        return {exact:exact.length,inventory};
      });
    }
    delete globalThis.tsuzuki;
  })()
]);
