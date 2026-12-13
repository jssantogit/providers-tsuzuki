// Kagane's public catalog and official Reader API. Use its ordinary one-shot
// integrity/access-token flow; no challenge solving, alternate origins or retries.
// Request/DTO conventions: keiyoushi/extensions-source, all/kagane (Apache-2.0).
import { makeClient, safeText, sourceId, chapterNumber } from "../mangadot/modules/http.js";

const SOURCE = "kagane";
const ORIGIN = "https://kagane.moe";
const LANG = { en: "en", "pt-br": "pt-BR", pt: "pt", es: "es" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const LIMIT = 35;
const MAX_ROWS = 16000;
const MAX_BYTES = 40 * 1024;
function id(raw) {
  if (typeof raw !== "string" || !ID.test(raw)) throw Error("MangaAll invalid API response");
  return raw;
}
function language(raw) {
  if (!Object.hasOwn(LANG, raw)) throw Error("MangaAll unsupported language");
  return LANG[raw];
}
function names(values, limit = 32, length = 160) {
  return [...new Set(values.map(v => safeText(v, length)).filter(Boolean))].slice(0,limit);
}
function bytes(value) {
  let total = 0;
  for (const point of value) {
    const n = point.codePointAt(0);
    total += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
  }
  return total;
}
function fingerprint(rows) {
  let hash = 2166136261;
  const text = JSON.stringify(rows);
  for (let i=0;i<text.length;i++) hash = Math.imul(hash ^ text.charCodeAt(i),16777619);
  return (hash >>> 0).toString(16).padStart(8,"0");
}
export function createKaganeCatalogTransport(request = makeClient(ORIGIN, [
  "/api/v2/search/series", /^\/api\/v2\/series\/[A-Za-z0-9_-]{1,64}(?:\/books\/index)?$/,
])) {
  return async (method, path, query = [], body = null, referer = ORIGIN + "/", extraHeaders = {}) => {
    const challengePath = path === "/api/integrity" ||
      /^\/api\/v2\/books\/[A-Za-z0-9_-]{1,64}$/.test(path);
    if (challengePath) {
      const validBody = path === "/api/integrity" ? body === "" : body === null;
      if (method !== "POST" || (path === "/api/integrity" && query.length !== 0) ||
          (path !== "/api/integrity" && (query.length !== 1 || query[0][0] !== "intent" || query[0][1] !== "Read")) ||
          !validBody) {
        throw Error("MangaAll unsupported endpoint");
      }
      const headers = {
        Accept: "application/json",
        Origin: ORIGIN,
        Referer: ORIGIN + "/",
        "User-Agent": "Tsuzuki-MangaAll/0.1",
      };
      // The upstream integrity endpoint receives a JSON string body; the
      // Read challenge uses an empty raw body and no Content-Type header.
      if (path === "/api/integrity") headers["Content-Type"] = "application/json";
      for (const [name, value] of Object.entries(extraHeaders)) {
        if (name !== "x-integrity-token" || typeof value !== "string" ||
            !/^[A-Za-z0-9._~-]{16,4096}$/.test(value)) {
          throw Error("MangaAll invalid request header");
        }
        headers[name] = value;
      }
      const params = query.map(([key, value]) =>
        encodeURIComponent(key) + "=" + encodeURIComponent(String(value))).join("&");
      const url = ORIGIN + path + (params ? "?" + params : "");
      const raw = await globalThis.tsuzuki.http.request(
        "POST", url, JSON.stringify(headers), body === null ? "" : JSON.stringify(body),
      );
      let envelope;
      try { envelope = JSON.parse(raw); } catch { throw Error("MangaAll invalid HTTP response"); }
      if (!Number.isInteger(envelope?.statusCode)) throw Error("MangaAll invalid HTTP response");
      if (envelope.statusCode < 200 || envelope.statusCode >= 300) {
        const error = Error("MangaAll HTTP " + envelope.statusCode);
        error.httpStatus = envelope.statusCode;
        throw error;
      }
      if (typeof envelope.body !== "string" || envelope.body.length > 2 * 1024 * 1024) {
        throw Error("MangaAll invalid response size");
      }
      let value;
      try { value = JSON.parse(envelope.body); } catch { throw Error("MangaAll invalid JSON"); }
      if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("MangaAll invalid API response");
      return value;
    }
    if (Object.keys(extraHeaders).length !== 0) throw Error("MangaAll invalid request header");
    if ((path === "/api/v2/search/series" && method !== "POST") ||
        (path !== "/api/v2/search/series" && method !== "GET")) {
      throw Error("MangaAll unsupported method");
    }
    return request(method, path, query, body, referer);
  };
}
export function createKaganeCatalogAdapter(api = createKaganeCatalogTransport(), { allowPages = false } = {}) {
  const transport = api;
  api = async (method, path, ...args) => {
    try { return await transport(method, path, ...args); }
    catch (error) {
      if (error instanceof Error && Number.isInteger(error.httpStatus)) {
        const operation = path === "/api/v2/search/series" ? "SEARCH" :
          path.endsWith("/books/index") ? "INVENTORY" :
          path === "/api/integrity" ? "INTEGRITY" :
          /^\/api\/v2\/books\//.test(path) ? "READER_ACCESS" : "DETAIL";
        error.sourceHttpOperation = operation;
      }
      throw error;
    }
  };
  async function detail(work) {
    const row = await api("GET","/api/v2/series/"+work);
    if (!safeText(row?.title,160) || (row.series_id != null && row.series_id !== work)) throw Error("MangaAll invalid API response");
    return row;
  }
  async function lookup(input) {
    const lang = language(input?.requestedLanguage);
    const title = safeText(input?.titles?.[0],160);
    if (!title) throw Error("MangaAll missing lookup title");
    const page = input.cursor == null ? 0 : Number(input.cursor);
    if (!Number.isInteger(page) || page < 0 || page >= 64 ||
        (input.cursor != null && String(page) !== input.cursor)) throw Error("MangaAll invalid cursor");
    const data = await api("POST","/api/v2/search/series",[["page",page],["size",LIMIT]],{
      title, source_type:["Official","Unofficial","Mixed"],content_lang:[lang],
    });
    if (!Array.isArray(data?.content) || data.content.length>LIMIT ||
        typeof data.last!=="boolean" || !Number.isInteger(data.total_pages) || data.total_pages<0 ||
        !Number.isInteger(data.total_elements)||data.total_elements<0 ||
        data.last !== (page+1>=data.total_pages) ||
        data.content.length!==Math.min(LIMIT,Math.max(0,data.total_elements-page*LIMIT))) throw Error("MangaAll invalid API response");
    const items=[],seen=new Set();
    let details=0,previews=0;
    for(const row of data.content) {
      const work=id(row?.series_id),title=safeText(row.title,160);
      if(!title||seen.has(work))throw Error("MangaAll invalid API response");
      seen.add(work);
      const item={externalWorkId:SOURCE+":"+work,title,aliases:names(Array.isArray(row.alternate_titles)?row.alternate_titles:[]),language:null};
      let verifiedDetail=null;
      if(details<3 && [title,...item.aliases].some(n=>n.normalize("NFKC").toLowerCase()===input.titles[0].trim().normalize("NFKC").toLowerCase())) {
        details++;
        try {
          const info=await detail(work);
          if(info.translated_language!==lang) continue;
          const detailTitle=safeText(info.title,160);
          const detailAliases=names(Array.isArray(info.series_alternate_titles)?info.series_alternate_titles.map(x=>x?.title):[]);
          const normalize=value=>value.normalize("NFKC").trim().toLowerCase();
          // Current upstream details DTO may omit series_id. In that case
          // require the exact requested route AND overlap with the search hit.
          const detailNames=new Set([detailTitle,...detailAliases].map(normalize));
          if(![title,...item.aliases].some(value=>detailNames.has(normalize(value)))) {
            item.detailOutcome="IDENTITY_MISMATCH";
          } else {
            item.title=detailTitle;
            item.aliases=names([title,...item.aliases,...detailAliases]).filter(x=>x!==item.title);
            const staff=Array.isArray(info.series_staff)?info.series_staff:[];
            const authors=[...new Set(staff.filter(x=>["author","story","original creator"].includes(safeText(x?.role,128).toLowerCase()))
              .map(x=>typeof x?.name==="string"?x.name.trim():""))];
            item.authors=authors.length<=8&&authors.every(name=>name.length>0&&name.length<=128)?authors:[];
            item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
            item.language=input.requestedLanguage;
            verifiedDetail=info;
          }
        } catch(error) {
          if([401,403,429].includes(error?.httpStatus))throw error;
          item.detailOutcome="DETAIL_FAILED";
          if(Number.isInteger(error?.httpStatus)&&error.httpStatus>=100&&error.httpStatus<=599)
            item.detailHttpStatus=error.httpStatus;
        }
      }
      if (input.coverageEvidenceVersion === 1 && item.detailOutcome?.startsWith("VERIFIED") &&
          item.authors?.length && previews < 1) {
        previews++;
        try {
          const {items:observed}=await inventory(work,input.requestedLanguage,verifiedDetail);
          if(observed.length) {
            item.coverageOutcome="OBSERVED";
            item.coverageObservedCount=Math.min(200,observed.length);
            item.coverageHasMore=observed.length>200;
            const numbers=observed.slice(0,200).map(row=>row.rawNumber).filter(Number.isFinite);
            if(numbers.length) {
              item.coverageMinMilli=Math.round(Math.min(...numbers)*1000);
              item.coverageMaxMilli=Math.round(Math.max(...numbers)*1000);
            }
          } else {
            item.coverageOutcome="EMPTY";
            item.coverageObservedCount=0;
            item.coverageHasMore=false;
          }
        } catch(error) {
          if([401,403,429].includes(error?.httpStatus))throw error;
          item.coverageOutcome="FAILED";
        }
      }
      items.push(item);
    }
    if(!data.last&&page===63)throw Error("MangaAll lookup cursor budget exhausted");
    return {items,nextCursor:data.last?null:String(page+1)};
  }
  async function inventory(work, facet, detailData = null) {
    const lang=language(facet);
    const info=detailData ?? await detail(work);
    if(info.translated_language!==lang)throw Error("MangaAll chapter language mismatch");
    const data=await api("GET","/api/v2/series/"+work+"/books/index",[["fields","List"]]);
    if(!Array.isArray(data?.fields)||!Array.isArray(data.books)||!Array.isArray(data.groups)||
        !Number.isInteger(data.count)||data.count!==data.books.length||data.count>MAX_ROWS||
        new Set(data.fields).size!==data.fields.length)throw Error("MangaAll invalid API response");
    const required=["book_id","title","released_at","page_count","sort_no","chapter_no","volume_no","group_ix"];
    if(required.some(f=>!data.fields.includes(f)))throw Error("MangaAll invalid API response");
    const items=[],seen=new Set(),pageCounts=new Map();
    for(const raw of data.books) {
      if(!Array.isArray(raw)||raw.length!==data.fields.length)throw Error("MangaAll invalid API response");
      const row=Object.fromEntries(data.fields.map((f,i)=>[f,raw[i]]));
      const book=id(row.book_id);
      if(seen.has(book)||!Number.isInteger(row.page_count)||row.page_count<0||!Array.isArray(row.group_ix))throw Error("MangaAll invalid API response");
      seen.add(book);
      pageCounts.set(book,row.page_count);
      if(!row.page_count)continue;
      const groups=row.group_ix.map(i=>{
        if(!Number.isInteger(i)||i<0||i>=data.groups.length)throw Error("MangaAll invalid API response");
        return safeText(data.groups[i]?.title,160);
      }).filter(Boolean);
      const number=chapterNumber(row.chapter_no), volume=chapterNumber(row.volume_no);
      const validVolume=volume!==null&&Number.isInteger(volume)&&volume>0?volume:null;
      const title=safeText(row.title,512)||null;
      const date=Number.isSafeInteger(row.released_at)&&row.released_at>=0&&row.released_at<=8640000000000?row.released_at*1000:null;
      items.push({providerChapterId:SOURCE+":"+work+":"+book,
        rawLabel:(validVolume===null?"":"Vol. "+validVolume+" ")+(number===null?(title||"Unnumbered source entry"):"Ch. "+number),
        rawNumber:number,...(validVolume===null?{}:{volume:validVolume}),title,language:facet,
        scanlationGroup:groups.join(", ").slice(0,160)||null,releaseDateMillis:date});
    }
    // Stable numbering order; do not manufacture numbers from sort_no.
    items.sort((a,b)=>(a.rawNumber??Infinity)-(b.rawNumber??Infinity)||a.providerChapterId.localeCompare(b.providerChapterId));
    return {items,info,pageCounts};
  }
  async function chapters(input) {
    const work=id(sourceId(SOURCE,input?.binding?.externalWorkId));
    const facet=input.binding.facetId;
    const {items}=await inventory(work,facet);
    const prefix="k1:"+work+":"+facet+":",generation=fingerprint(items);
    let offset=0;
    if(input.cursor!=null) {
      if(typeof input.cursor!=="string"||!input.cursor.startsWith(prefix))throw Error("MangaAll invalid cursor");
      const match=/^([a-f0-9]{8}):([1-9][0-9]{0,4})$/.exec(input.cursor.slice(prefix.length));
      if(!match||match[1]!==generation||Number(match[2])>=items.length)throw Error("MangaAll inventory changed");
      offset=Number(match[2]);
    }
    const result=[];let used=0;
    while(offset+result.length<items.length&&result.length<100) {
      const row=items[offset+result.length],size=bytes(JSON.stringify(row))+1;
      if(size>MAX_BYTES)throw Error("MangaAll invalid response size");
      if(used+size>MAX_BYTES)break;
      used+=size;result.push(row);
    }
    const end=offset+result.length;
    return {items:result,nextCursor:end<items.length?prefix+generation+":"+end:null};
  }
  // Research-only browser handoff. This does not claim native page delivery
  // or permission to extract protected media. The official reader renders
  // its own content, access controls and credits in the user's browser.
  async function officialReaderTarget(input) {
    const work=id(sourceId(SOURCE,input?.binding?.externalWorkId));
    const facet=input.binding.facetId;
    language(facet);
    const prefix=SOURCE+":"+work+":";
    if(typeof input.providerChapterId!=="string"||!input.providerChapterId.startsWith(prefix))
      throw Error("MangaAll chapter source mismatch");
    const book=id(input.providerChapterId.slice(prefix.length));
    // A URL assembled from IDs is not enough: attest exact membership and
    // nonzero page inventory in the correct translated edition first.
    const {items:rows,info}=await inventory(work,facet);
    if(!rows.some(row=>row.providerChapterId===prefix+book))
      throw Error("MangaAll chapter work or language mismatch");
    const slug=info.slug;
    // Both bare-ID and slug-ID routes are represented by the public client.
    // Never trust a URL or origin supplied by an upstream detail response.
    if(slug!=null&&slug!==""&&(typeof slug!=="string"||!/^[A-Za-z0-9_-]{1,200}$/.test(slug)))
      throw Error("MangaAll invalid API response");
    const segment=slug?slug+"-"+work:work;
    return Object.freeze({
      type:"official_reader_url",
      url:ORIGIN+"/series/"+segment+"/reader/"+book,
    });
  }
  async function pages(input) {
    if (!allowPages) throw Error("Kagane Reader access transport unavailable");
    const work=id(sourceId(SOURCE,input?.binding?.externalWorkId));
    const facet=input?.binding?.facetId;
    language(facet);
    const prefix=SOURCE+":"+work+":";
    if(typeof input?.providerChapterId!=="string"||!input.providerChapterId.startsWith(prefix))
      throw Error("MangaAll chapter source mismatch");
    const book=id(input.providerChapterId.slice(prefix.length));
    const {items:rows,pageCounts}=await inventory(work,facet);
    if(!rows.some(row=>row.providerChapterId===prefix+book))
      throw Error("MangaAll chapter work or language mismatch");
    const expectedPages=pageCounts.get(book);
    if(!Number.isInteger(expectedPages)||expectedPages<1||expectedPages>5000)
      throw Error("MangaAll invalid API response");

    // Use the site's ordinary integrity-token and chapter-read flow. No token
    // reuse, challenge solving, alternate hosts, or retry after a refusal.
    const integrity=await api("POST","/api/integrity",[],"");
    const integrityToken=typeof integrity?.token==="string"?integrity.token:"";
    if(!/^[A-Za-z0-9._~-]{16,4096}$/.test(integrityToken)||
        !Number.isSafeInteger(integrity.exp)||integrity.exp<=0)
      throw Error("MangaAll invalid API response");
    const challenge=await api("POST","/api/v2/books/"+book,[["intent","Read"]],null,ORIGIN+"/",{
      "x-integrity-token":integrityToken,
    });
    const accessToken=typeof challenge?.accessToken==="string"?challenge.accessToken:"";
    const cacheUrl=typeof challenge?.cacheUrl==="string"?challenge.cacheUrl.replace(/\/$/,""):"";
    const pages=challenge?.manifest?.pages;
    if(!/^[A-Za-z0-9._~-]{16,4096}$/.test(accessToken)||
        cacheUrl!=="https://kstatic.to"||!Array.isArray(pages)||
        pages.length!==expectedPages||pages.length>5000)
      throw Error("MangaAll invalid API response");
    const seen=new Set(), seenPageIds=new Set();
    const ordered=pages.map(row=>{
      const ext=row?.ext==null?"jxl":row.ext;
      if(!Number.isSafeInteger(row?.pageNumber)||row.pageNumber<0||
          !/^[A-Za-z0-9_-]{1,64}$/.test(row?.pageUuid||"")||
          typeof ext!=="string"||!/^(?:jpe?g|png|webp|jxl|avif)$/i.test(ext))
        throw Error("MangaAll invalid page metadata");
      if(seen.has(row.pageNumber)||seenPageIds.has(row.pageUuid))throw Error("MangaAll invalid page metadata");
      seen.add(row.pageNumber);seenPageIds.add(row.pageUuid);
      return {...row,ext};
    }).sort((a,b)=>a.pageNumber-b.pageNumber);
    const start=ordered[0]?.pageNumber;
    if((start!==0&&start!==1)||ordered.some((row,index)=>row.pageNumber!==start+index))
      throw Error("MangaAll invalid page metadata");
    return {
      type:"page_list",
      pages:ordered.map(row=>({
        url:cacheUrl+"/api/v2/books/page/original/"+book+"/"+row.pageUuid+"."+row.ext+"?token="+encodeURIComponent(accessToken),
        headers:{Origin:ORIGIN,Referer:ORIGIN+"/"},
      })),
    };
  }
  return Object.freeze({lookup,chapters,pages,officialReaderTarget,readingReady:allowPages});
}
