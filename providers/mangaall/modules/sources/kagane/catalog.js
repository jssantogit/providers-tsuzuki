// Kagane's ordinary metadata API; no reader challenge or integrity emulation.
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
  return async (method, path, query = [], body = null) => {
    if ((path === "/api/v2/search/series" && method !== "POST") ||
        (path !== "/api/v2/search/series" && method !== "GET")) throw Error("MangaAll unsupported method");
    return request(method,path,query,body);
  };
}
export function createKaganeCatalogAdapter(api = createKaganeCatalogTransport()) {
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
    let details=0;
    for(const row of data.content) {
      const work=id(row?.series_id),title=safeText(row.title,160);
      if(!title||seen.has(work))throw Error("MangaAll invalid API response");
      seen.add(work);
      const item={externalWorkId:SOURCE+":"+work,title,aliases:names(Array.isArray(row.alternate_titles)?row.alternate_titles:[]),language:null};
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
            item.authors=names(staff.filter(x=>["author","story","original creator"].includes(safeText(x?.role,128).toLowerCase())).map(x=>x?.name),8,128);
            item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
            item.language=input.requestedLanguage;
          }
        } catch(error) {
          item.detailOutcome="DETAIL_FAILED";
          if(Number.isInteger(error?.httpStatus)&&error.httpStatus>=100&&error.httpStatus<=599)
            item.detailHttpStatus=error.httpStatus;
        }
      }
      items.push(item);
    }
    if(!data.last&&page===63)throw Error("MangaAll lookup cursor budget exhausted");
    return {items,nextCursor:data.last?null:String(page+1)};
  }
  async function inventory(work, facet) {
    const lang=language(facet);
    const info=await detail(work);
    if(info.translated_language!==lang)throw Error("MangaAll chapter language mismatch");
    const data=await api("GET","/api/v2/series/"+work+"/books/index",[["fields","List"]]);
    if(!Array.isArray(data?.fields)||!Array.isArray(data.books)||!Array.isArray(data.groups)||
        !Number.isInteger(data.count)||data.count!==data.books.length||data.count>MAX_ROWS||
        new Set(data.fields).size!==data.fields.length)throw Error("MangaAll invalid API response");
    const required=["book_id","title","released_at","page_count","sort_no","chapter_no","volume_no","group_ix"];
    if(required.some(f=>!data.fields.includes(f)))throw Error("MangaAll invalid API response");
    const items=[],seen=new Set();
    for(const raw of data.books) {
      if(!Array.isArray(raw)||raw.length!==data.fields.length)throw Error("MangaAll invalid API response");
      const row=Object.fromEntries(data.fields.map((f,i)=>[f,raw[i]]));
      const book=id(row.book_id);
      if(seen.has(book)||!Number.isInteger(row.page_count)||row.page_count<0||!Array.isArray(row.group_ix))throw Error("MangaAll invalid API response");
      seen.add(book);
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
    return {items,info};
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
  async function pages() { throw Error("Kagane Reader access transport unavailable"); }
  // An official-reader handoff is NOT a native page-list capability.
  return Object.freeze({lookup,chapters,pages,officialReaderTarget,readingReady:false});
}
