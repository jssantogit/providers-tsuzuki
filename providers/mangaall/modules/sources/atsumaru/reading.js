// Candidate direct public API integration. Endpoint conventions from
// trashpenguin/seanime-extensions and Keiyoushi src/en/atsumaru (reviewed 2026-12-10).
// No challenge solving, borrowed sessions, or alternate origins.
import { makeClient, safeText, sourceId, chapterNumber, dateMillis } from "../mangadot/modules/http.js";

const ORIGIN = "https://atsu.moe";
const CDN = "https://cdn.atsu.moe";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SIZE = 24;
const CHAPTER_LIMIT = 16000;
const BYTE_LIMIT = 40 * 1024;

function id(raw) {
  if (typeof raw !== "string" || !ID.test(raw)) throw Error("MangaAll invalid API response");
  return raw;
}
function english(value) {
  if (value !== "en") throw Error("MangaAll unsupported language");
}
function labels(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(v => safeText(v, 160)).filter(Boolean))].slice(0,32);
}
function fingerprint(rows) {
  let hash = 2166136261;
  for (const character of JSON.stringify(rows)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16).padStart(8,"0");
}
function bytes(value) {
  let total = 0;
  for (const point of value) {
    const n = point.codePointAt(0);
    total += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
  }
  return total;
}
function imageUrl(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 2048 || /[\\\x00-\x20?#]/u.test(raw) ||
      /%(?:2e|2f|5c)/i.test(raw)) throw Error("MangaAll untrusted image origin");
  const url = raw.startsWith("//cdn.atsu.moe/static/") ? "https:" + raw : raw.startsWith("/static/") ? CDN + raw : raw;
  if (!url.startsWith(CDN + "/static/") || url.split("/").some(s => s === "." || s === "..") || url.endsWith("/")) {
    throw Error("MangaAll untrusted image origin");
  }
  return url;
}
export function createAtsumaruAdapter(api = makeClient(ORIGIN, [
  "/collections/manga/documents/search", "/api/manga/page", "/api/manga/allChapters", "/api/read/chapter",
])) {
  async function detail(work) {
    const result = await api("GET", "/api/manga/page", [["id",work]]);
    const data = result?.mangaPage;
    if (data?.id !== work || !safeText(data.title,160) || !Array.isArray(data.authors) ||
        !Array.isArray(data.otherNames)) throw Error("MangaAll invalid API response");
    return data;
  }
  function isNovel(row) {
    return [row?.type,row?.medium].some(value=>typeof value==="string" && /novel/i.test(value));
  }
  function titleKey(value) {
    return typeof value==="string"?value.normalize("NFKC").trim().toLowerCase():"";
  }
  async function lookup(input) {
    english(input?.requestedLanguage);
    const title = safeText(input?.titles?.[0], 160);
    if (!title) throw Error("MangaAll missing lookup title");
    const cursor = input.cursor;
    if (cursor != null && (typeof cursor !== "string" || !/^[1-9][0-9]{0,2}$/.test(cursor))) throw Error("MangaAll invalid cursor");
    const page = cursor == null ? 1 : Number(cursor);
    const data = await api("GET", "/collections/manga/documents/search", [
      ["q",title], ["query_by","title,englishTitle,otherNames"], ["page",page], ["per_page",SIZE],
    ]);
    if (!Array.isArray(data?.hits) || data.hits.length > SIZE || !Number.isInteger(data.found) ||
        data.found < 0 || data.found > SIZE * 999 ||
        data.hits.length !== Math.min(SIZE,Math.max(0,data.found-(page-1)*SIZE))) {
      throw Error("MangaAll invalid API response");
    }
    const seen = new Set();
    const items = [];
    let details = 0, previews = 0;
    for (const hit of data.hits) {
      const row = hit?.document, work = id(row?.id), name = safeText(row?.title,160);
      if (!name || seen.has(work)) throw Error("MangaAll invalid API response");
      seen.add(work);
      // Unknown format is retained as a bibliographic hint, not automatic
      // identity proof. Explicit novel rows cannot enter a comics Reader.
      if (isNovel(row)) continue;
      const item={externalWorkId:"atsumaru:"+work,title:name,
        aliases:labels([...(Array.isArray(row.otherNames)?row.otherNames:[]),row.englishTitle]),
        language:null};
      const exact=[name,...item.aliases].some(value=>titleKey(value)===titleKey(title));
      if (exact && details<2) {
        details++;
        try {
          const data=await detail(work);
          if (isNovel(data)) continue;
          item.title=safeText(data.title,160);
          item.aliases=labels([name,...item.aliases,...data.otherNames]).filter(x=>x!==item.title);
          // Explicit creator records only. Do not infer authors from title,
          // scanlator names or a catalog cross-ID.
          item.authors=[...new Set(data.authors
            .filter(author=>author && typeof author.type==="string" &&
              ["author","writer","story","story & art","story and art","original creator"].includes(author.type.toLowerCase()))
            .map(author=>safeText(author.name,128)).filter(Boolean))].slice(0,8);
          item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
          if(input.coverageEvidenceVersion===1&&item.authors.length&&previews<1) {
            previews++;
            try {
              const rows=await inventory(work), sample=rows.slice(0,200);
              const numbers=sample.map(row=>row.rawNumber).filter(n=>n!==null&&n>=0&&n<=1000000).map(n=>Math.round(n*1000));
              item.coverageOutcome=sample.length?"OBSERVED":"EMPTY";
              item.coverageObservedCount=sample.length;
              item.coverageHasMore=rows.length>sample.length;
              if(numbers.length) {
                item.coverageMinMilli=Math.min(...numbers);
                item.coverageMaxMilli=Math.max(...numbers);
              }
            } catch { item.coverageOutcome="FAILED"; }
          }
        } catch { item.detailOutcome="DETAIL_FAILED"; }
      }
      items.push(item);
    }
    return {items,nextCursor:page*SIZE<data.found?String(page+1):null};
  }
  async function inventory(work) {
    const response = await api("GET","/api/manga/allChapters",[["mangaId",work]]);
    if (!Array.isArray(response?.chapters) || response.chapters.length>CHAPTER_LIMIT) throw Error("MangaAll invalid API response");
    const seen = new Set();
    return response.chapters.map(row=>{
      const chapter=id(row?.id);
      if (seen.has(chapter) || (row.mangaId!=null && row.mangaId!==work) ||
          (row.language!=null && row.language!=="en")) throw Error("MangaAll invalid API response");
      seen.add(chapter);
      const number=chapterNumber(row.number);
      const title=safeText(row.title,512)||null;
      return {providerChapterId:"atsumaru:"+work+":"+chapter,
        rawLabel:number==null?(title||"Unnumbered source entry"):"Ch. "+number,
        rawNumber:number,title,language:"en",scanlationGroup:safeText(row.group?.name,160)||null,
        releaseDateMillis:dateMillis(row.createdAt)};
    });
  }
  async function chapters(input) {
    const work=sourceId("atsumaru",input?.binding?.externalWorkId);
    id(work); english(input.binding.facetId);
    const rows=await inventory(work), generation=fingerprint(rows);
    const prefix="a1:"+work+":";
    let offset=0;
    if (input.cursor!=null) {
      if (typeof input.cursor!=="string" || !input.cursor.startsWith(prefix)) throw Error("MangaAll invalid cursor");
      const match=/^([a-f0-9]{8}):([1-9][0-9]{0,4})$/.exec(input.cursor.slice(prefix.length));
      if (!match || match[1]!==generation || Number(match[2])>=rows.length) throw Error("MangaAll inventory changed");
      offset=Number(match[2]);
    }
    const items=[]; let used=0;
    while (offset+items.length<rows.length && items.length<100) {
      const row=rows[offset+items.length], size=bytes(JSON.stringify(row))+1;
      if (size>BYTE_LIMIT) throw Error("MangaAll invalid response size");
      if (used+size>BYTE_LIMIT) break;
      used+=size; items.push(row);
    }
    const next=offset+items.length;
    return {items,nextCursor:next<rows.length?prefix+generation+":"+next:null};
  }
  async function pages(input) {
    const work=sourceId("atsumaru",input?.binding?.externalWorkId);
    id(work); english(input.binding.facetId);
    const prefix="atsumaru:"+work+":";
    if (typeof input.providerChapterId!=="string" || !input.providerChapterId.startsWith(prefix)) throw Error("MangaAll chapter source mismatch");
    const chapter=id(input.providerChapterId.slice(prefix.length));
    // Prove membership against the source inventory rather than assuming a
    // chapter ID belongs to the requested work.
    if (!(await inventory(work)).some(row=>row.providerChapterId===input.providerChapterId)) throw Error("MangaAll chapter work mismatch");
    const referer=ORIGIN+"/read/"+work+"/"+chapter;
    const data=await api("GET","/api/read/chapter",[["mangaId",work],["chapterId",chapter]],null,referer);
    const record=data?.readChapter;
    if (!record || (record.id!=null&&record.id!==chapter) || (record.mangaId!=null&&record.mangaId!==work) ||
        (record.language!=null&&record.language!=="en") || !Array.isArray(record.pages) ||
        !record.pages.length || record.pages.length>5000) throw Error("MangaAll invalid API response");
    // The current public DTO guarantees array order but not an ordinal.
    // Accept either all explicit ordinals or an entirely ordered array.
    const explicit=record.pages.every(row=>row?.number!=null);
    if(!explicit&&record.pages.some(row=>row?.number!=null))throw Error("MangaAll invalid page metadata");
    const numbers=new Set(), urls=new Set();
    const rows=record.pages.map((row,index)=>{
      const n=!explicit?index:typeof row?.number==="number" || (typeof row?.number==="string" && /^\d+$/.test(row.number)) ? Number(row.number) : NaN, url=imageUrl(row?.image);
      if(url.startsWith(CDN+"/static/promo/"))throw Error("Atsumaru chapter unavailable");
      if (!Number.isInteger(n)||n<0||numbers.has(n)||urls.has(url)) throw Error("MangaAll invalid page metadata");
      numbers.add(n);urls.add(url);return {n,url};
    }).sort((a,b)=>a.n-b.n);
    if (rows.some((row,i)=>row.n!==rows[0].n+i)) throw Error("MangaAll invalid page metadata");
    const result=rows.map(row=>({url:row.url,headers:{Referer:referer}}));
    if (bytes(JSON.stringify(result))>BYTE_LIMIT) throw Error("MangaAll invalid response size");
    return {type:"page_list",pages:result};
  }
  return Object.freeze({lookup,chapters,pages,readingReady:true});
}
