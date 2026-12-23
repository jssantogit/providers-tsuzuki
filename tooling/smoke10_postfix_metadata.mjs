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
  const uncommon=items.filter(x=>!(x.rawLabel==="Ch. "+x.rawNumber||x.rawLabel.startsWith("Ch. "+x.rawNumber+" - "))).slice(0,30).map(x=>({number:x.rawNumber,label:x.rawLabel.replace(/[\p{L}]+/gu,"L").slice(0,100),title:x.title?.replace(/[\p{L}]+/gu,"L").slice(0,80)}));
  return {uncommon,normalized,shapes,prefixes,rows:items.length,numbered:items.filter(x=>Number.isFinite(x.rawNumber)).length,
    unidentifiedLanguage:items.filter(x=>x.language==null).length,
    duplicateNumbers:items.filter(x=>Number.isFinite(x.rawNumber)).length-new Set(items.filter(x=>Number.isFinite(x.rawNumber)).map(x=>x.rawNumber)).size};
}
async function step(source,name,fn){
  try{const out=await fn();report(source,name,{outcome:"OK",...out});}
  catch(e){report(source,name,{outcome:"FAILED",httpStatus:Number.isInteger(e?.httpStatus)?e.httpStatus:null,error:stopped.has(source)?"STOPPED":e?.message==="BODY_BUDGET"?"BODY_BUDGET":"ADAPTER_REJECTED"});}
}
await step("webcomics","creator",async()=>{
  const api=createWebcomicsAdapter(async(route,facet,body)=>{
    const res=await request("webcomics",route,origins.webcomics+"/api/web/v4/book/"+route,"POST",{Accept:"application/json","Content-Type":"application/json",Origin:"https://webcomicsapp.com",Referer:"https://webcomicsapp.com/",lang:"0"},JSON.stringify(body));
    if(res.statusCode!==200)throw Error("HTTP");
    const j=JSON.parse(res.body);if(j.code!==1000||!j.data)throw Error("API");
    if(route==="info"&&j.data.name==="Once Upon a time in Spirit Sword Mountain"){
      report("webcomics","CREATOR_FIELDS",{name:j.data.name,author:j.data.author??null,matchingFields:Object.keys(j.data).filter(x=>/author|artist|creator|original/i.test(x))});
    }
    return j.data;
  });
  const found=await api.lookup({titles:["Once Upon a time in Spirit Sword Mountain"],requestedLanguage:"en",coverageEvidenceVersion:1});
  return {matches:found.items.filter(x=>x.title==="Once Upon a time in Spirit Sword Mountain").map(x=>({authors:x.authors,aliases:x.aliases,coverage:x.coverageOutcome,detail:x.detailOutcome})),nextCursor:found.nextCursor};
});
const ids=[101176,123995,141958,107966,113485,154474];
const query="{"+ids.map(id=>"m"+id+":Media(id:"+id+",type:MANGA){id idMal format countryOfOrigin title{romaji english native} startDate{year month day} chapters volumes staff(perPage:15){edges{role node{name{full native alternative}}}}}").join(" ")+"}";
try{
  const r=await fetch("https://graphql.anilist.co",{method:"POST",headers:{Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify({query}),credentials:"omit",redirect:"manual",signal:AbortSignal.timeout(10000)});
  report("anilist","DETAIL",{status:r.status});
  if(r.status===200&&r.headers.get("cf-mitigated")!=="challenge"){
    let n=0,parts=[];const reader=r.body.getReader();try{while(true){let x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>128*1024){await reader.cancel();throw Error("BOUND");}parts.push(x.value);}}finally{reader.releaseLock();}
    const j=JSON.parse(new TextDecoder().decode(Buffer.concat(parts)));
    for(const id of ids){const x=j.data?.["m"+id];if(x?.id===id)report("anilist","NATIVE_CREDIT",{id,idMal:x.idMal,title:x.title,format:x.format,origin:x.countryOfOrigin,start:x.startDate,chapters:x.chapters,volumes:x.volumes,staff:x.staff?.edges?.map(y=>({role:y.role,name:y.node?.name}))});}
  }else await r.body?.cancel();
}catch{report("anilist","DETAIL",{outcome:"UNVERIFIED"});}
