// WEBTOON public web catalog. No account, cookies, paid episode unlocking,
// mobile private API, access-control bypass or image quality rewriting.
import { exactLookupTitleMatches, lookupTitleMatches } from "../../router.js";
const SITE="https://www.webtoons.com", SOURCE="webtoon";
const LANG=new Set(["en","es"]);
const SLUG="[a-z0-9][a-z0-9_-]{0,95}";
const NUM="[1-9][0-9]{0,9}";
const WORK=new RegExp("^webtoon:(en|es):("+SLUG+"):("+SLUG+"):("+NUM+")$");
const MAX_LIST_PAGES=100, MAX_PAGE_ROWS=100;
const invalid=()=>{throw Error("MangaAll invalid API response");};
function decode(s){
  return s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[0-9a-f]{1,6});/gi,v=>{
    const k=v.slice(1,-1).toLowerCase(),map={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "};
    if(Object.hasOwn(map,k))return map[k];
    const n=k.startsWith("#x")?parseInt(k.slice(2),16):Number(k.slice(1));
    return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):v;
  });
}
function bytes(s){
  let n=0;
  for(const c of s){const cp=c.codePointAt(0);n+=cp<=127?1:cp<=2047?2:cp<=65535?3:4;}
  return n;
}
function label(s,max=160){
  const v=decode(s.replace(/<[^>]*>/g," ")).replace(/\s+/g," ").trim();
  return v&&v.length<=max&&!/[\x00-\x1f\x7f<>]/.test(v)?v:null;
}
function attrs(s){
  const out=Object.create(null);
  for(const m of s.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)){
    const k=m[1].toLowerCase();
    if(!Object.hasOwn(out,k))out[k]=decode(m[2]??m[3]??m[4]);
  }
  return out;
}
function cls(a,c){return (a.class??"").split(/\s+/).includes(c);}
function textByClass(html,classes,tags="h1|h3|p|span|div|a"){
  const result=[];
  // Inspect each opening tag separately so nested spans in divs are not skipped.
  const open=new RegExp("<("+tags+")\\b([^>]*)>","gi");
  for(const m of html.matchAll(open)){
    const a=attrs(m[2]);if(!classes.some(c=>cls(a,c)))continue;
    const close=new RegExp("</"+m[1]+"\\s*>","i").exec(html.slice(m.index+m[0].length));
    if(!close)continue;
    const v=label(html.slice(m.index+m[0].length,m.index+m[0].length+close.index));
    if(v)result.push(v);
  }
  return [...new Set(result)];
}
function creatorNames(html){
  // The work's own creator dialog exposes one adjacent role/name pair per
  // contributor. Recommended works also contain .author and .title elements.
  const result=[];
  for(const m of html.matchAll(/<div\b([^>]*)>/gi)){
    if(!cls(attrs(m[1]),"_authorInnerContent"))continue;
    const start=m.index+m[0].length;
    let depth=1,end=-1;
    for(const tag of html.slice(start).matchAll(/<\/?div\b[^>]*>/gi)){
      depth+=tag[0].startsWith("</")?-1:1;
      if(depth===0){end=start+tag.index;break;}
    }
    if(end<0)return [];
    const inner=html.slice(start,end);
    for(const pair of inner.matchAll(/<p\b([^>]*)>([^<>]*)<\/p\s*>\s*<h3\b([^>]*)>([^<>]*)<\/h3\s*>/gi)){
      if(!cls(attrs(pair[1]),"by")||!cls(attrs(pair[3]),"title"))continue;
      const role=label(pair[2]),name=label(pair[4],128);
      if(role&&/^(?:Written by|Art by|Adapted by|Original work by)$/i.test(role)&&name)result.push(name);
    }
  }
  return [...new Set(result)].slice(0,8);
}
function anchors(html){
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)].map(m=>({a:attrs(m[1]),inner:m[2]}));
}
function workLink(raw,facet){
  if(typeof raw!=="string")return null;
  const relative=raw.startsWith(SITE+"/")?raw.slice(SITE.length):raw;
  const m=new RegExp("^/(en|es)/("+SLUG+")/("+SLUG+")/list\\?([^#]+)$").exec(relative);
  if(!m||m[1]!==facet)return null;
  const ids=[...m[4].matchAll(/(?:^|&)title_no=([^&]+)/g)];
  if(ids.length!==1||!new RegExp("^"+NUM+"$").test(ids[0][1]))return null;
  const key=SOURCE+":"+m[1]+":"+m[2]+":"+m[3]+":"+ids[0][1];
  return key.length<=145?key:null;
}
function workParts(key,facet){
  const m=WORK.exec(key??"");
  if(!m||key.length>145||m[1]!==facet)throw Error("MangaAll invalid work ID");
  return {key,facet,category:m[2],slug:m[3],id:m[4],path:"/"+m[1]+"/"+m[2]+"/"+m[3]};
}
function listUrl(w,page=1){return SITE+w.path+"/list?title_no="+w.id+"&sort=oldest&page="+page;}
function viewerLink(raw,w){
  if(typeof raw!=="string")return null;
  const relative=raw.startsWith(SITE+"/")?raw.slice(SITE.length):raw;
  if(!relative.startsWith(w.path+"/"))return null;
  const tail=relative.slice(w.path.length+1);
  const m=new RegExp("^("+SLUG+")/viewer\\?([^#]+)$").exec(tail);
  if(!m)return null;
  const title=[...m[2].matchAll(/(?:^|&)title_no=([^&]+)/g)];
  const episode=[...m[2].matchAll(/(?:^|&)episode_no=([^&]+)/g)];
  if(title.length!==1||title[0][1]!==w.id||episode.length!==1||!new RegExp("^"+NUM+"$").test(episode[0][1]))return null;
  return {episode:episode[0][1],url:SITE+w.path+"/"+m[1]+"/viewer?title_no="+w.id+"&episode_no="+episode[0][1]};
}
function pageIdentity(html,w,kind,episode=null){
  // Require the canonical or OpenGraph URL of the actual returned document.
  // A challenge, login, cross-work or locale redirect cannot self-attest.
  for(const m of html.matchAll(/<(?:link|meta)\b([^>]*)>/gi)){
    const a=attrs(m[1]);
    const raw=a.rel==="canonical"?a.href:a.property==="og:url"?a.content:null;
    if(kind==="list"&&workLink(raw,w.facet)===w.key)return true;
    if(kind==="viewer"&&viewerLink(raw,w)?.episode===episode)return true;
  }
  return false;
}
function nextPage(html,page,w=null){
  for(const {a,inner} of anchors(html)){
    const params=[...(a.href??"").matchAll(/(?:[?&])page=([^&#]*)(?=&|$)/g)];
    if(params.length!==1||!(/^[1-9]\d*$/.test(params[0][1])))continue;
    const next=Number(params[0][1]);
    if(!Number.isSafeInteger(next)||next<=page)continue;
    if(w&&workLink(a.href,w.facet)!==w.key)continue;
    const marked=cls(a,"pg_next")||cls(a,"pagination")||cls(a,"pg_page")||a.rel==="next"||/^\d+$/.test(a["aria-label"]??"");
    // Native numbered controls can be unclassed anchors with nested spans.
    // For inventories only, accept an explicit number matching the same-work
    // page parameter; never infer continuation from arbitrary external links.
    if(marked||(w&&label(inner)===String(next)))return true;
  }
  return false;
}
function episodeNumber(title){
  // Native episode_no is identity, not a canonical chapter number.
  // Do not invent a sequence for prologues, extras, or ambiguous seasons.
  const m=/^(?:episode|ep\.?|chapter|ch\.?|episodio|cap[ií]tulo|cap\.?)\s*#?\s*(\d{1,6}(?:\.\d{1,3})?)(?:\s*[-:–(].*|\s*)$/i.exec(title);
  return m?Number(m[1]):null;
}
function episodeRows(html,w){
  const result=[],seen=new Set(),observed=[];
  for(const m of html.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li\s*>/gi)){
    const a=attrs(m[1]),inner=m[2];
    if(!a["data-episode-no"]&&!cls(a,"_episodeItem"))continue;
    // A malformed identified episode cannot silently disappear from a complete inventory.
    if(a["data-episode-no"]&&!new RegExp("^"+NUM+"$").test(a["data-episode-no"]))invalid();
    const explicitId=a["data-episode-no"];
    if(explicitId){
      if(seen.has(explicitId))invalid();
      seen.add(explicitId);observed.push(Number(explicitId));
    }
    // Explicit locked/app-only states are never delivered to native Reader.
    if(/(?:locked|fast_pass|daily_pass|ad_pass|app_only|ico_lock)/i.test((a.class??"")+" "+inner)||
       a["data-free"]==="false"||a["data-access"]==="paid")continue;
    const links=anchors(inner).map(x=>viewerLink(x.a.href,w)).filter(Boolean);
    if(links.length!==1)invalid();
    const link=links[0];
    if(a["data-episode-no"]&&a["data-episode-no"]!==link.episode)invalid();
    const title=textByClass(inner,["subj","title"],"span|p|strong")[0];
    if(!title)invalid();
    if(!explicitId){
      if(seen.has(link.episode))invalid();
      seen.add(link.episode);observed.push(Number(link.episode));
    }
    result.push({...link,title,rawNumber:episodeNumber(title)});
  }
  if(!observed.length)invalid(); // Changed markup is never proof of a complete empty inventory.
  return {rows:result,observed};
}
function imagePages(html,w,episode){
  if(!pageIdentity(html,w,"viewer",episode))invalid();
  const open=/<div\b([^>]*)>/gi;
  let start=-1;
  for(const m of html.matchAll(open)){
    const a=attrs(m[1]);
    if(a.id!=="_imageList")continue;
    if(a["data-access"]==="paid"||a["data-free"]==="false"||
      /(?:locked|fast_pass|daily_pass|ad_pass|app_only|ico_lock)/i.test(a.class??""))
      throw Error("WEBTOON public viewer unavailable");
    start=m.index+m[0].length;break;
  }
  if(start<0)throw Error("WEBTOON public viewer unavailable");
  // Match the closing container, including nested divs, not adjacent ads.
  let depth=1,end=-1;
  for(const m of html.slice(start).matchAll(/<\/?div\b[^>]*>/gi)){
    depth+=m[0].startsWith("</")?-1:1;
    if(depth===0){end=start+m.index;break;}
  }
  if(end<0)invalid();
  const pages=[],seen=new Set();
  for(const m of html.slice(start,end).matchAll(/<img\b([^>]*)>/gi)){
    const a=attrs(m[1]),url=a["data-url"];
    if(!url)continue;
    if(!/^https:\/\/(?:webtoon-phinf|webtoon-image-phinf|swebtoon-phinf)\.pstatic\.net\/[^\s\\#]+$/u.test(url)||
       /%(?:2e|2f|5c)/i.test(url)||seen.has(url))invalid();
    seen.add(url);pages.push({url,headers:{Referer:SITE+"/"}});
  }
  if(!pages.length||pages.length>5000||bytes(JSON.stringify(pages))>40*1024)invalid();
  return {type:"page_list",pages};
}
export function createWebtoonPublicTransport(){
  return async url=>{
    if(typeof url!=="string"||!url.startsWith(SITE+"/")||/[\s\\#]/.test(url))invalid();
    const raw=await globalThis.tsuzuki.http.request("GET",url,JSON.stringify({
      Accept:"text/html",Referer:SITE+"/","User-Agent":"Tsuzuki-MangaAll/0.1 (+https://github.com/jssantogit/providers-tsuzuki)"
    }),null);
    let res;try{res=JSON.parse(raw);}catch{invalid();}
    if(!Number.isInteger(res?.statusCode))invalid();
    if(res.statusCode!==200){const e=Error("MangaAll HTTP "+res.statusCode);e.httpStatus=res.statusCode;throw e;}
    if(typeof res.body!=="string"||bytes(res.body)>192*1024)invalid();
    return res.body;
  };
}
export function createWebtoonAdapter(get=createWebtoonPublicTransport()){
  async function listDocument(w,page){
    const html=await get(listUrl(w,page));
    // Explicit challenges are terminal and never treated as an individual
    // malformed detail. Do not probe additional work URLs on a challenge.
    if(/<(?:form|div)\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:challenge-form|cf-chl-captcha|g-recaptcha|h-captcha)\b[^"']*["']/i.test(html)){
      const error=Error("WEBTOON public document challenged");error.challengeRequired=true;throw error;
    }
    if(!pageIdentity(html,w,"list"))invalid();
    return html;
  }
  async function list(w,page){
    const html=await listDocument(w,page);
    const parsed=episodeRows(html,w);
    return {html,...parsed,more:nextPage(html,page,w)};
  }
  async function lookup(input){
    const facet=input?.requestedLanguage;
    if(!LANG.has(facet))throw Error("MangaAll unsupported language");
    const title=input?.titles?.[0];
    if(typeof title!=="string"||!title.trim()||title.length>160)invalid();
    const page=input.cursor==null?1:Number(input.cursor);
    if(!Number.isInteger(page)||page<1||page>MAX_LIST_PAGES||(input.cursor!=null&&String(page)!==input.cursor))invalid();
    const html=await get(SITE+"/"+facet+"/search?keyword="+encodeURIComponent(title)+"&page="+page);
    if(!/webtoon_list|search_result|search_none|no_result/i.test(html))invalid();
    const items=[],seen=new Set();
    for(const {a,inner} of anchors(html)){
      const key=workLink(a.href,facet),name=textByClass(inner,["title","subj"],"p|span|strong")[0];
      if(!key||!name||seen.has(key)||!lookupTitleMatches(input.titles,{title:name}))continue;
      seen.add(key);
      const item={externalWorkId:key,title:name,language:facet};
      if(items.length<3&&exactLookupTitleMatches(input.titles,name)){
        try {
          const w=workParts(key,facet),details=await listDocument(w,1);
          const official=textByClass(details,["subj"],"h1|h3")[0];
          if(!official||!exactLookupTitleMatches([name],official))invalid();
          const credits=creatorNames(details);
          const authors=credits.length?credits:textByClass(details,["author"],"a|span").filter(v=>v.length<=128).slice(0,8);
          item.title=official;item.aliases=official===name?[]:[name];
          item.authors=authors;
          item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
          if(input.coverageEvidenceVersion===1){
            // Verified bibliography and public episode inventory are independent.
            // A malformed episode must not erase a verified work or become an
            // empty/complete inventory. The chapters and pages paths still fail closed.
            try {
              const {rows}=episodeRows(details,w),more=nextPage(details,1,w);
              item.coverageOutcome=rows.length?"OBSERVED":more?"UNKNOWN":"EMPTY";
              if(rows.length||!more){
                item.coverageObservedCount=rows.length;item.coverageHasMore=more;
                const numbers=rows.map(r=>r.rawNumber).filter(n=>n!==null).map(n=>Math.round(n*1000));
                if(numbers.length){item.coverageMinMilli=Math.min(...numbers);item.coverageMaxMilli=Math.max(...numbers);}
              }
            } catch(error) {
              if(error?.message!=="MangaAll invalid API response")throw error;
              item.coverageOutcome="FAILED";
            }
          }
        } catch(error) {
          // A broken details response does not erase independent search hits.
          // Keep only the observed search locator/title; no authority, alias or
          // coverage evidence is manufactured. Refusal/rate limit and unknown
          // transport errors (e.g. cancellation) remain terminal.
          const status=error?.httpStatus;
          if([401,403,429,451].includes(status)||error?.challengeRequired===true)throw error;
          if(error?.message!=="MangaAll invalid API response"&&
             !(Number.isInteger(status)&&status>=400&&status<=599))throw error;
          delete item.aliases;delete item.authors;
          delete item.coverageOutcome;delete item.coverageObservedCount;
          delete item.coverageHasMore;delete item.coverageMinMilli;delete item.coverageMaxMilli;
          item.title=name;item.detailOutcome="DETAIL_FAILED";
          if(Number.isInteger(status))item.detailHttpStatus=status;
        }
      }
      items.push(item);if(items.length>200)invalid();
    }
    const more=nextPage(html,page);
    if(more&&page===MAX_LIST_PAGES)throw Error("MangaAll lookup cursor budget exhausted");
    return {items,nextCursor:more?String(page+1):null};
  }
  async function chapters(input){
    const w=workParts(input?.binding?.externalWorkId,input?.binding?.facetId);
    const page=input.cursor==null?1:Number(input.cursor);
    if(!Number.isInteger(page)||page<1||page>MAX_LIST_PAGES||(input.cursor!=null&&String(page)!==input.cursor))invalid();
    const found=await list(w,page);
    if(found.rows.length>MAX_PAGE_ROWS||found.more&&page===MAX_LIST_PAGES)invalid();
    // An empty page with continuation is not a complete empty inventory.
    return {items:found.rows.map(row=>({providerChapterId:w.key+":"+row.episode,rawLabel:row.title,
      title:row.title,rawNumber:row.rawNumber,language:w.facet,scanlationGroup:null,releaseDateMillis:null})),
      nextCursor:found.more?String(page+1):null};
  }
  async function pages(input){
    const w=workParts(input?.binding?.externalWorkId,input?.binding?.facetId),prefix=w.key+":";
    const id=input?.providerChapterId;
    if(typeof id!=="string"||!id.startsWith(prefix)||!new RegExp("^"+NUM+"$").test(id.slice(prefix.length)))invalid();
    const episode=id.slice(prefix.length);
    // Reconfirm public inventory membership; never manufacture a viewer link.
    const first=await list(w,1),wanted=Number(episode);
    let row=first.rows.find(r=>r.episode===episode);
    if(row)return imagePages(await get(row.url),w,episode);
    if(first.more){
      // Oldest-first pagination keeps earlier positions stable as new episodes
      // publish. Native episode numbers may have gaps: the computed page is
      // only a hint, and the returned public row is still mandatory.
      const min=Math.min(...first.observed),max=Math.max(...first.observed);
      if((wanted>max||wanted<min)&&first.observed.length>0){
        // Some public lists ignore the requested oldest-first order. Infer
        // direction from the wanted episode's position relative to page 1,
        // then apply the same bounded membership search in either direction.
        // A page hint is never an authorization to construct a viewer URL.
        const ascending=wanted>max,distance=ascending?wanted-min:max-wanted;
        const observedIds=new Set(first.observed);
        let lo=2,hi=MAX_LIST_PAGES;
        let guess=Math.min(hi,Math.max(lo,Math.floor(distance/first.observed.length)+1));
        for(let attempt=0;attempt<8&&lo<=hi;attempt++){
          const found=await list(w,guess);
          // A stale or repeated page makes the bounded ordering search
          // inconclusive; never revisit the viewer through conflicting rows.
          for(const id of found.observed){
            if(observedIds.has(id))invalid();
            observedIds.add(id);
          }
          row=found.rows.find(r=>r.episode===episode);
          if(row)return imagePages(await get(row.url),w,episode);
          const low=Math.min(...found.observed),high=Math.max(...found.observed);
          if(wanted>=low&&wanted<=high)break; // no public row in this range
          const earlier=ascending?wanted<low:wanted>high;
          if(earlier)hi=guess-1;
          else if(!found.more)break;
          else lo=guess+1;
          guess=Math.floor((lo+hi)/2);
        }
      }
    }
    throw Error("WEBTOON episode not available for public reading");
  }
  return Object.freeze({lookup,chapters,pages,readingReady:true});
}
