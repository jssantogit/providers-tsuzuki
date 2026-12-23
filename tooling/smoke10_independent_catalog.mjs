// Public catalog lookup: only four precise queries selected from Smoke10.
// No auth, rate-limit retry, private account, tracking data or manga pages.
const origin="https://api.mangaupdates.com";
const cases=[
 {native:"末世凡人",english:"The Last Human"},
 {native:"鬼医凤九",english:"The Ghostly Doctor"}
];
const normalize=x=>typeof x==="string"?x.normalize("NFKC").toLowerCase().trim().replace(/\s+/g," "):"";
let halted=false;
async function call(path,body){
 if(halted)throw Error("STOP");
 const r=await fetch(origin+path,{method:body?"POST":"GET",headers:{Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000),redirect:"manual",credentials:"omit"});
 if([401,403,429].includes(r.status)||r.status>=300&&r.status<400){halted=true;await r.body?.cancel();throw Error("STOP");}
 if(r.status!==200){await r.body?.cancel();throw Error("HTTP_"+r.status);}
 const reader=r.body.getReader();let parts=[],length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>256*1024){await reader.cancel();throw Error("BUDGET");}parts.push(value);}}finally{reader.releaseLock();}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
}
function names(record){return [record.title,...(Array.isArray(record.associated)?record.associated.map(x=>x.title??x.name):[])].map(normalize).filter(Boolean);}
for(const c of cases){
 if(halted)break;
 try{
   const found=await call("/v1/series/search",{search:c.native,page:1,perpage:10,filter_types:["drama cd","novel"]});
   const rows=found.results?.map(x=>x.record)??[];
   const candidates=rows.filter(r=>names(r).includes(normalize(c.native))||names(r).includes(normalize(c.english))).slice(0,3);
   console.log("MU_PROBE|"+JSON.stringify({query:c.native,rows:rows.length,total:found.total_hits??null,candidates:candidates.length}));
   // Search DTOs may omit native aliases. Inspect at most the top one as a retrieval
   // hint if no candidate claims the requested title. Never assign identity from rank.
   for(const row of (candidates.length?candidates:rows.slice(0,1))){
     if(!Number.isSafeInteger(row.series_id)||row.series_id<=0)continue;
     const d=await call("/v1/series/"+row.series_id);
     const exactId=d.series_id===row.series_id;
     const n=names(d);
     const exactNative=n.includes(normalize(c.native)),exactEnglish=n.includes(normalize(c.english));
     console.log("MU_PROBE|"+JSON.stringify({query:c.native,id:row.series_id,exactId,exactNative,exactEnglish,format:d.type,authors:exactId&&exactNative&&exactEnglish?(d.authors??[]).slice(0,6).map(x=>({name:typeof x.name==="string"?x.name.slice(0,128):null,type:x.type??null})):[]}));
   }
 }catch(e){console.log("MU_PROBE|"+JSON.stringify({query:c.native,error:halted?"STOPPED":"UNVERIFIED"}));}
}
