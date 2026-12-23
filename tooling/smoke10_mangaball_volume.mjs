import {createMangaBallDirectAdapter} from "../providers/mangaall/modules/sources/mangaball/main.js";
import {exactLookupTitleMatches} from "../providers/mangaall/modules/router.js";
const origin="https://mangaball.net";
let count=0,halted=false;
const request=async(method,path,query=[],body=null)=>{
 if(halted||++count>12)throw Error("BOUND");
 if(!/^\/api\/v1\/(?:title\/(?:search-advanced|detail\/[A-Za-z0-9_-]{1,128})|chapter\/chapter-listing-by-title-id)$/.test(path))throw Error("ROUTE");
 const u=new URL(origin+path);for(const [k,v] of query)u.searchParams.set(k,v);
 let r;try{r=await fetch(u,{method,headers:{Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(8000)});}catch{halted=true;throw Error("TRANSPORT");}
 console.log("BALL_PROBE|"+JSON.stringify({operation:path.includes("chapter-listing")?"INVENTORY":path.includes("detail")?"DETAIL":"SEARCH",http:r.status}));
 if(r.status!==200){await r.body?.cancel();if([401,403,429].includes(r.status)||r.status>=300&&r.status<400)halted=true;const e=Error("HTTP");e.httpStatus=r.status;throw e;}
 const rd=r.body.getReader();let parts=[],length=0;try{while(true){const {done,value}=await rd.read();if(done)break;length+=value.byteLength;if(length>2*1024*1024){await rd.cancel();throw Error("BUDGET");}parts.push(value);}}finally{rd.releaseLock();}
 const json=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
 if(path.includes("chapter-listing")){
   const grouped=Array.isArray(json.ALL_CHAPTERS),rows=grouped?json.ALL_CHAPTERS:json.data;
   if(Array.isArray(rows)){
     const perLang={};
     const consume=(row,parent)=>{
       const raw=parent?.number_float??parent?.number??row.number;
       const n=Number(String(raw).replace(/^ch\.\s*/i,""));
       const language=row.language??row.lang??"unknown";
       if(!["en","es","pt","pt-br","pt-pt"].includes(language))return;
       const v=Number(parent?.volume??row.volume);
       const data=perLang[language]??={rows:0,unknown:0,withoutVolume:0,groups:new Map()};
       data.rows++;
       if(!Number.isFinite(n)){data.unknown++;return;}
       const volume=Number.isInteger(v)&&v>0?v:null;
       if(volume==null)data.withoutVolume++;
       const values=data.groups.get(n)??new Set();values.add(volume);data.groups.set(n,values);
     };
     for(const row of rows)if(grouped&&Array.isArray(row.translations)){for(const tr of row.translations)consume(tr,row);}else if(!grouped)consume(row,null);
     console.log("BALL_PROBE|"+JSON.stringify({inventoryAll:Object.entries(perLang).map(([language,d])=>({language,rows:d.rows,unknown:d.unknown,withoutVolume:d.withoutVolume,multiVolume:[...d.groups].filter(([,v])=>v.size>1).map(([number,v])=>({number,volumes:[...v]})).slice(0,20)}))}));
   }
 }
 return json;
};
const adapter=createMangaBallDirectAdapter(request);
for(const title of ["Blue Period","A Bride's Story","Usogui"]){
 if(halted)break;
 try{
   const found=await adapter.lookup({titles:[title],requestedLanguage:"en",editorialEvidenceVersion:1,diagnosticsVersion:1});
   const matches=found.items.filter(x=>x.detailOutcome?.startsWith("VERIFIED")&&[x.title,...(x.aliases??[])].some(name=>exactLookupTitleMatches([title],name)));
   if(matches.length!==1){console.log("BALL_PROBE|"+JSON.stringify({title,verifiedExact:matches.length}));continue;}
   const work=matches[0],binding={externalWorkId:work.externalWorkId,facetId:"en"};
   const r=await adapter.chapters({binding});
   const groups=new Map();
   for(const x of r.items){
     const key=String(x.rawNumber);const list=groups.get(key)??[];list.push(x);groups.set(key,list);
   }
   const conflicting=[...groups.values()].filter(rows=>new Set(rows.map(x=>x.volume)).size>1);
   console.log("BALL_PROBE|"+JSON.stringify({title,verifiedExact:1,rows:r.items.length,continuation:r.nextCursor!=null,
       noVolume:r.items.filter(x=>x.volume==null).length,unknownNumber:r.items.filter(x=>x.rawNumber==null).length,
       conflictingNumberVolumeGroups:conflicting.length,
       conflictRows:conflicting.reduce((sum,x)=>sum+x.length,0),
       groups:conflicting.slice(0,8).map(rows=>({number:rows[0].rawNumber,volumes:[...new Set(rows.map(x=>x.volume??null))]}))}));
 }catch{console.log("BALL_PROBE|"+JSON.stringify({title,error:halted?"STOPPED":"UNVERIFIED"}));}
}
