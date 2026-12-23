// Run the actual candidate adapter against the publicly verified work metadata.
import {createWebtoonAdapter} from "../providers/mangaall/modules/sources/webtoon/reading.js";
const host="https://www.webtoons.com";
let budget=6,stopped=false;
const web=createWebtoonAdapter(async url=>{
  if(stopped||--budget<0||!url.startsWith(host+"/"))throw Error("STOPPED");
  const r=await fetch(url,{headers:{Accept:"text/html"},redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(8000)});
  if(r.status!==200||r.headers.get("cf-mitigated")==="challenge"){stopped=true;console.log("CREDIT_REAL|"+JSON.stringify({status:r.status}));await r.body?.cancel();throw Error("STOPPED");}
  let n=0,parts=[];const rd=r.body.getReader();try{while(true){const x=await rd.read();if(x.done)break;n+=x.value.byteLength;if(n>192*1024){await rd.cancel();throw Error("BOUND");}parts.push(x.value);}}finally{rd.releaseLock();}
  return new TextDecoder().decode(Buffer.concat(parts));
});
for(const [title,id,expected] of [["Like Wind on a Dry Branch","2405",["Dalsaeowl","Hwaeum"]],["The Lazy Lord Masters the Sword","3349",["Dodomoon","doip","Second Star"]]]){
  if(stopped)break;
  try{
    const r=await web.lookup({titles:[title],requestedLanguage:"en",coverageEvidenceVersion:1});
    const item=r.items.find(x=>x.externalWorkId.endsWith(":"+id));
    const ok=!!item&&expected.every(x=>item.authors?.includes(x));
    console.log("CREDIT_REAL|"+JSON.stringify({title,ok,authors:item?.authors??[],coverage:item?.coverageOutcome??null}));
    if(!ok)process.exitCode=1;
  }catch{console.log("CREDIT_REAL|"+JSON.stringify({title,ok:false,reason:"UNVERIFIED"}));process.exitCode=1;}
}
