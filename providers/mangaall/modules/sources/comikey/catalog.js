// Public catalog and anonymous free-episode inventory only.
// DTO conventions from keiyoushi/extensions-source src/all/comikey.
// The native Host must provide ordinary HTML parsing and official reader
// access; this module does not read app-check tokens or protected manifests.
import { safeText, chapterNumber, dateMillis } from "../mangadot/modules/http.js";
import { publicComikeySearch, publicComikeyDetail } from "./public-html.js";

const SOURCE="comikey";
const SITES=Object.freeze({br:"https://br.comikey.com",global:"https://comikey.com"});
const LANG=Object.freeze({"pt-br":"pt-br",en:"en",es:"es"});
const GUNDAM="https://gundam.comikey.net";
const SLUG=/^[a-z0-9-]{1,100}$/;
const ID=/^[A-Za-z0-9_-]{1,64}$/;
function facet(lang) {
  if(!Object.hasOwn(LANG,lang))throw Error("MangaAll unsupported language");
  return LANG[lang];
}
function workId(site,id,slug) {
  if(!Object.hasOwn(SITES,site)||typeof id!=="string"||!/^[0-9]{1,12}$/.test(id)||!SLUG.test(slug))
    throw Error("MangaAll invalid work ID");
  return SOURCE+":"+site+":"+id+":"+slug;
}
function binding(input) {
  const lang=facet(input?.binding?.facetId);
  const match=/^comikey:(br|global):([0-9]{1,12}):([a-z0-9-]{1,100})$/.exec(input?.binding?.externalWorkId);
  if(!match||(match[1]==="br"&&lang!=="pt-br"))throw Error("MangaAll invalid work ID");
  return {lang,site:match[1],id:match[2],slug:match[3]};
}
function bookLink(site,value) {
  if(typeof value!=="string")throw Error("MangaAll invalid API response");
  const origin=SITES[site],path=value.startsWith(origin+"/")?value.slice(origin.length):value;
  const match=/^\/comics\/([a-z0-9-]{1,100})\/([0-9]{1,12})\/?$/.exec(path);
  if(!match)throw Error("MangaAll invalid API response");
  return {site,slug:match[1],id:match[2],url:origin+"/comics/"+match[1]+"/"+match[2]+"/"};
}
async function publicEpisodes({id,lang,site}) {
  const url=GUNDAM+"/comic.public/"+id+"/episodes?language="+encodeURIComponent(lang);
  const response=await globalThis.tsuzuki.http.request("GET",url,JSON.stringify({
    Accept:"application/json",Origin:SITES[site],
    Referer:SITES[site]+"/",
    "User-Agent":"Tsuzuki-MangaAll/0.1 (+https://github.com/jssantogit/providers-tsuzuki)",
  }));
  let envelope;
  try{envelope=JSON.parse(response)}catch{throw Error("MangaAll invalid HTTP response")}
  if(!Number.isInteger(envelope?.statusCode))throw Error("MangaAll invalid HTTP response");
  if(envelope.statusCode<200||envelope.statusCode>=300) {
    const error=Error("MangaAll HTTP "+envelope.statusCode);error.httpStatus=envelope.statusCode;throw error;
  }
  if(typeof envelope.body!=="string"||envelope.body.length>2*1024*1024)throw Error("MangaAll invalid response size");
  try{return JSON.parse(envelope.body)}catch{throw Error("MangaAll invalid JSON")}
}
export function createComikeyCatalogAdapter({searchDocument=publicComikeySearch,detailDocument=publicComikeyDetail,episodes=publicEpisodes,now=()=>Date.now()}={}) {
  // Host-supplied parsers may read public HTML or normal authenticated
  // catalog documents; no credentials or sensitive session data are passed.
  async function lookup(input) {
    const lang=facet(input?.requestedLanguage),site=lang==="pt-br"?"br":"global";
    if(typeof searchDocument!=="function")throw Error("Comikey HTML search transport unavailable");
    const q=safeText(input?.titles?.[0],160),page=input.cursor==null?1:Number(input.cursor);
    if(!q||!Number.isInteger(page)||page<1||page>64||(input.cursor!=null&&String(page)!==input.cursor))throw Error("MangaAll invalid cursor");
    const result=await searchDocument({site,lang,url:SITES[site]+"/comics/?q="+encodeURIComponent(q)+"&page="+page});
    if(!Array.isArray(result?.items)||result.items.length>200||typeof result.hasNext!=="boolean"||
      (result.hasNext&&!result.items.length))throw Error("MangaAll invalid API response");
    const seen=new Set(),items=[];
    let details=0;
    for(const row of result.items) {
      const link=bookLink(site,row?.url),title=safeText(row?.title,160),externalWorkId=workId(site,link.id,link.slug);
      if(!title||seen.has(link.id))throw Error("MangaAll invalid API response");
      seen.add(link.id);
      const item={externalWorkId,title,language:null,url:link.url};
      if(details<2&&title.normalize("NFKC").toLowerCase()===q.normalize("NFKC").toLowerCase()) {
        details++;
        try {
          const detail=await detailDocument({site,lang,id:link.id,slug:link.slug});
          const canonical=bookLink(site,detail?.link);
          if(canonical.id!==link.id||!safeText(detail.name,160))throw Error("MangaAll invalid API response");
          item.title=safeText(detail.name,160);
          item.aliases=item.title===title?[]:[title];
          item.authors=[...new Set((Array.isArray(detail.author)?detail.author:[]).map(a=>safeText(a?.name,128)).filter(Boolean))].slice(0,8);
          item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
        } catch {item.detailOutcome="DETAIL_FAILED";}
      }
      items.push(item);
    }
    if(page===64&&result.hasNext)throw Error("MangaAll lookup cursor budget exhausted");
    return {items,nextCursor:result.hasNext?String(page+1):null};
  }
  async function inventory(input) {
    const b=binding(input);
    if(typeof detailDocument!=="function")throw Error("Comikey HTML detail transport unavailable");
    const detail=await detailDocument(b);
    const link=bookLink(b.site,detail?.link);
    if(link.id!==b.id||!safeText(detail.name,160)||![0,1,2].includes(detail.format))
      throw Error("MangaAll invalid API response");
    const data=await episodes(b);
    if(!Array.isArray(data?.episodes)||data.episodes.length>16000)throw Error("MangaAll invalid API response");
    const rows=[],seen=new Set();
    for(const row of data.episodes) {
      if(typeof row?.id!=="string"||!ID.test(row.id)||seen.has(row.id))throw Error("MangaAll invalid API response");
      seen.add(row.id);
      // Missing price is NOT proof of a free episode. Public anonymous
      // inventory never uses an owned flag to infer access.
      if(!Number.isSafeInteger(row.finalPrice)||row.finalPrice!==0)continue;
      const date=dateMillis(row.releasedAt),number=chapterNumber(row.number);
      if(date===null||date>now()||number===null)continue;
      const title=safeText(row.title,512);
      if(!title)throw Error("MangaAll invalid API response");
      rows.push({providerChapterId:SOURCE+":"+b.site+":"+b.id+":"+row.id,
        rawLabel:title,rawNumber:number,title,language:b.lang,scanlationGroup:null,releaseDateMillis:date});
    }
    return {rows,link,format:detail.format};
  }
  async function chapters(input) {
    const b=binding(input),{rows}=await inventory(input);
    let h=2166136261;
    const serialized=JSON.stringify(rows);
    for(let i=0;i<serialized.length;i++)h=Math.imul(h^serialized.charCodeAt(i),16777619);
    const prefix="c2:"+b.site+":"+b.id+":"+b.lang+":"+(h>>>0).toString(16)+":";
    let offset=0;
    if(input.cursor!=null) {
      if(typeof input.cursor!=="string"||!input.cursor.startsWith(prefix))throw Error("MangaAll inventory changed");
      const raw=input.cursor.slice(prefix.length);
      if(!/^[1-9][0-9]{0,4}$/.test(raw)||Number(raw)>=rows.length)throw Error("MangaAll invalid cursor");
      offset=Number(raw);
    }
    const items=[];let used=0;
    while(offset+items.length<rows.length&&items.length<100) {
      const row=rows[offset+items.length],size=JSON.stringify(row).length*3+1;
      if(used+size>40*1024)break;
      items.push(row);used+=size;
    }
    if(!items.length&&offset<rows.length)throw Error("MangaAll invalid response size");
    const next=offset+items.length;
    return {items,nextCursor:next<rows.length?prefix+next:null};
  }
  // Ordinary navigation to the publisher's own reader. This is deliberately
  // NOT a page list or a grant to extract protected resources.
  async function officialReaderTarget(input) {
    const b=binding(input),{rows,link,format}=await inventory(input);
    const row=rows.find(x=>x.providerChapterId===input.providerChapterId);
    if(!row)throw Error("Comikey episode not available in public inventory");
    const rawId=row.providerChapterId.slice((SOURCE+":"+b.site+":"+b.id+":").length);
    const episodeId=rawId.includes("-")?rawId.slice(rawId.indexOf("-")+1):rawId;
    if(!/^[A-Za-z0-9]{1,64}$/.test(episodeId)||!Number.isFinite(row.rawNumber)||
       row.rawNumber<0||row.rawNumber>1000000)throw Error("MangaAll invalid chapter ID");
    const number=String(row.rawNumber);
    if(!/^\d+(?:\.\d{1,3})?$/.test(number))throw Error("MangaAll invalid chapter ID");
    const chapterPrefix=format===2?"episode":b.site==="global"&&b.lang==="es"?"capitulo-espanol":
      b.site==="global"&&b.lang==="pt-br"?"capitulo-portugues":"chapter";
    return {type:"official_reader_url",url:SITES[b.site]+"/read/"+link.slug+"/"+episodeId+"/"+chapterPrefix+"-"+number.replace(".","-")+"/"};
  }
  async function pages(){throw Error("Comikey official Reader transport unavailable")}
  return Object.freeze({lookup,chapters,pages,officialReaderTarget,readingReady:false});
}
