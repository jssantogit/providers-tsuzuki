// Read-only one-shot diagnostics. No signed requests, credentials, challenges,
// images, retries, redirects or raw response bodies in logs.
import {createWebtoonAdapter} from "../providers/mangaall/modules/sources/webtoon/reading.js";
import {createWebcomicsAdapter} from "../providers/mangaall/modules/sources/webcomics/reading.js";
import * as dot from "../providers/mangaall/modules/sources/mangadot/modules/mangadot.js";
const limits={webcomics:10,mangadot:8,kitsu:4};
const count={},stopped=new Set();
const origins={webcomics:"https://official-website-api.webcomicsapp.com",mangadot:"https://mangadot.net",kitsu:"https://kitsu.app"};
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
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>(source==="mangadot"&&operation==="INVENTORY"?2*1024*1024:192*1024)){await reader.cancel();throw Error("BODY_BUDGET");}parts.push(value);}
  }finally{reader.releaseLock();}
  const text=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts));
  return {statusCode:status,body:text};
}
function summarize(items){
  const shapes={},prefixes={};
  for(const item of items){
    const title=item.title??"";
    const num=String(item.rawNumber);
    const shape=!title?"EMPTY":title===num?"REPEATED_NUMBER":/^[0-9]+$/.test(title)?"OTHER_INTEGER":/^[0-9]+[.:]/.test(title)?"NUMERIC_PREFIX":/^\(/.test(title)?"PARENTHESIZED":/^\[/.test(title)?"BRACKETED":/^[^\p{L}\p{N}]/u.test(title)?"PUNCTUATION_PREFIX":/^(chapter|ch\.?|episode)\s*\d/i.test(title)?"CHAPTER_MARKER":/^[\p{L}]/u.test(title)?"LETTER_PREFIX":"OTHER";
    const key=shape+":"+(Number.isInteger(item.rawNumber)?"INTEGER":"FRACTION");
    shapes[key]=(shapes[key]??0)+1;
    if(shape==="PARENTHESIZED"||shape==="NUMERIC_PREFIX"){
      const p=/^\(\s*(\d+(?:\.\d+)?)\s*\)$/.exec(title);
      const n=/^(\d+(?:\.\d+)?)[.:]\s*(.*)$/.exec(title);
      const kind=p?"PAREN_NUMBER_"+(Number(p[1])===item.rawNumber?"SAME":"DIFFERENT"):n?"PREFIX_"+(Number(n[1])===item.rawNumber?"SAME":"DIFFERENT")+"_"+(n[2]?"TITLE":"EMPTY"):"OTHER_PAREN";
      const v=prefixes[kind]??={count:0,samples:[]};
      v.count++;
      if(v.samples.length<2){
        // Only numeric/title punctuation structure, not chapter title text.
        v.samples.push({number:item.rawNumber,pattern:title.replace(/[\p{L}]+/gu,"L").slice(0,80)});
      }
    }
  }
  const normalized=items.filter(x=>x.rawLabel==="Ch. "+x.rawNumber||x.rawLabel.startsWith("Ch. "+x.rawNumber+" - ")).length;
  const uncommon=items.filter(x=>{
    const title=x.title??"";
    return x.rawNumber===0||(!Number.isInteger(x.rawNumber)&&/\.0\d/.test(String(x.rawNumber)))||
      (!/^[a-z]/i.test(title.normalize("NFD").replace(/\p{M}/gu,""))&&title!==String(x.rawNumber));
  }).slice(0,60).map(x=>({number:x.rawNumber,title:x.title?.slice(0,80),label:x.rawLabel.slice(0,100)}));
  return {uncommon,normalized,shapes,prefixes,rows:items.length,numbered:items.filter(x=>Number.isFinite(x.rawNumber)).length,
    unidentifiedLanguage:items.filter(x=>x.language==null).length,
    duplicateNumbers:items.filter(x=>Number.isFinite(x.rawNumber)).length-new Set(items.filter(x=>Number.isFinite(x.rawNumber)).map(x=>x.rawNumber)).size};
}
async function step(source,name,fn){
  try{const out=await fn();report(source,name,{outcome:"OK",...out});}
  catch(e){report(source,name,{outcome:"FAILED",httpStatus:Number.isInteger(e?.httpStatus)?e.httpStatus:null,error:stopped.has(source)?"STOPPED":e?.message==="BODY_BUDGET"?"BODY_BUDGET":"ADAPTER_REJECTED"});}
}
await Promise.all([
  (async()=>{
    const source="mangadot";
    globalThis.tsuzuki={http:{request:async(method,url,headers,body)=>{
      const pathname=new URL(url).pathname;
      if(!/^\/api\/search$|^\/api\/manga\/[1-9][0-9]{0,15}\/chapters\/list$/.test(pathname))throw Error("ROUTE");
      return JSON.stringify(await request(source,pathname==="/api/search"?"SEARCH":"INVENTORY",url,method,JSON.parse(headers),body));
    }}};
    for(const title of ["Usogui","Your Throne"]){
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
