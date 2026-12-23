// Inspect only public creator metadata markup; no raw HTML or images retained.
const pages=[
 ["Like Wind on a Dry Branch","https://www.webtoons.com/en/fantasy/like-wind-on-a-dry-branch/list?title_no=2405"],
 ["The Lazy Lord Masters the Sword","https://www.webtoons.com/en/fantasy/the-lazy-lord-masters-the-sword/list?title_no=3349"]
];
const role=/^(?:Written by|Art by|Adapted by|Original work by)$/i;
for(const [title,url] of pages){
 try{
  const r=await fetch(url,{headers:{Accept:"text/html"},redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(10000)});
  console.log("CREDIT_PROBE|"+JSON.stringify({title,status:r.status}));
  if(r.status!==200||r.headers.get("cf-mitigated")==="challenge"){await r.body?.cancel();break;}
  const rd=r.body.getReader();let length=0,parts=[];try{while(true){const {done,value}=await rd.read();if(done)break;length+=value.byteLength;if(length>192*1024){await rd.cancel();throw Error("BOUND");}parts.push(value);}}finally{rd.releaseLock();}
  const html=new TextDecoder().decode(Buffer.concat(parts));
  const attrs=x=>{
    const m=/\bclass\s*=\s*["']([^"']+)["']/i.exec(x);return m?.[1]?.slice(0,100)??null;
  };
  const text=x=>x.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
  const tags=[...html.matchAll(/<(span|p|strong|h[1-6]|a|em|div)\b([^>]*)>([^<>]{1,128})<\/\1\s*>/gi)];
  const markers=tags.filter(m=>role.test(text(m[3]))).map(m=>({index:m.index,role:text(m[3]),tag:m[1],class:attrs(m[2])}));
  const structures=markers.map(m=>{
    const following=tags.find(x=>x.index>m.index&&x.index-m.index<600&&!role.test(text(x[3]))&&/^[\p{L}\p{N} ._'-]{1,100}$/u.test(text(x[3])));
    const gap=following?html.slice(m.index,following.index).replace(/>[^<>]+</g,"><").slice(0,600):null;
    const preceding=html.slice(Math.max(0,m.index-300),m.index).replace(/>[^<>]+</g,"><").slice(-300);
    return {gap,preceding,role:m.role,roleTag:m.tag,roleClass:m.class,nameTag:following?.[1]??null,nameClass:following?attrs(following[2]):null,name:following?text(following[3]):null};
  });
  const authorTags=tags.filter(m=>attrs(m[2])?.split(/\s+/).includes("author")).map(m=>({tag:m[1],class:attrs(m[2]),text:text(m[3]).slice(0,128)})).slice(0,8);
  console.log("CREDIT_PROBE|"+JSON.stringify({title,structures,authorTags}));
 }catch{console.log("CREDIT_PROBE|"+JSON.stringify({title,error:"UNVERIFIED"}));break;}
}
