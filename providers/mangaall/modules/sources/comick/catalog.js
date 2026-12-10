// Research adapter for official Comick catalog metadata only.
// Reference contract: comick.dev/docs. Direct catalog transport candidate;
// explorer schema and Reader delivery are not verified. No mirrors or OAuth.
import { makeClient, safeText, sourceId, chapterNumber, dateMillis } from "../mangadot/modules/http.js";
import { lookupTitleMatches } from "../../router.js";
const SOURCE = "comick";
const LANGS = new Set(["en","pt-br","pt","es"]);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const LIMIT = 30;
const MAX_ROWS = 16000;
const MAX_PAGES = Math.ceil(MAX_ROWS / LIMIT);
function facet(value) {
  if (!LANGS.has(value)) throw Error("MangaAll unsupported language");
  return value;
}
function id(value) {
  if (typeof value !== "string" || !ID.test(value)) throw Error("MangaAll invalid API response");
  return value;
}
function textList(rows, field) {
  if (!Array.isArray(rows)) return [];
  return [...new Set(rows.map(row => safeText(row?.[field])).filter(Boolean))].slice(0,32);
}
// Do not truncate an author list into misleading positive/negative identity evidence.
// Host accepts at most eight names of 128 characters.
function hostAuthors(values) {
  if (!Array.isArray(values)) return [];
  const names = [...new Set(values.map(value => typeof value === "string" ? value.trim() : ""))];
  return names.length <= 8 && names.every(name => name.length > 0 && name.length <= 128) ? names : [];
}
function detailTransportFailure(error) {
  const match = /^MangaAll HTTP ([1-5][0-9]{2})$/.exec(error?.message || "");
  const status = Number.isInteger(error?.httpStatus) ? error.httpStatus : match ? Number(match[1]) : null;
  if (status === null || !(status === 408 || status === 429 || status === 401 || status === 403 || (status >= 500 && status <= 599))) return null;
  return { status, restricted: [401,403,429].includes(status) };
}
// Candidate catalog route mapping. The public search path is documented;
// detail and inventory DTOs remain subject to verification against the
// current Catalog API explorer. No alternate hosts or automatic retries.
export function createComickCatalogHttpTransport() {
  const request = makeClient("https://api.comick.dev", [
    "/v1.0/search",
    /^\/v1\.0\/comic\/[A-Za-z0-9_-]{1,128}(?:\/chapters)?$/,
  ]);
  return async function api(method, pathname, query = []) {
    if (method !== "GET") throw Error("MangaAll unsupported method");
    if (pathname === "/v1.0/search/") {
      return request(method, "/v1.0/search", [...query, ["media_type", "manga"]]);
    }
    return request(method, pathname, query);
  };
}
export function createComickCatalogAdapter(api = createComickCatalogHttpTransport()) {
  if (typeof api !== "function") throw Error("Comick catalog transport required");
  async function lookup(input) {
    facet(input?.requestedLanguage);
    if (input?.cursor != null) throw Error("MangaAll invalid cursor");
    const title = safeText(input?.titles?.[0],100);
    if (title.length < 2) throw Error("MangaAll missing lookup title");
    // Bounded lookup is non-exhaustive at the response limit. Do not promote
    // an apparent unique result or invent a continuation.
    const rows = await api("GET","/v1.0/search/",[["q",title],["limit",LIMIT]]);
    if (!Array.isArray(rows) || rows.length >= LIMIT) throw Error("MangaAll invalid API response");
    const items = [], seen = new Set();
    let detailCalls = 0, detailRestricted = false;
    for (const row of rows) {
      const hid = id(row?.hid), name = safeText(row?.title);
      if (!name || seen.has(hid)) throw Error("MangaAll invalid API response");
      seen.add(hid);
      const candidate = { externalWorkId:SOURCE+":"+hid, title:name, language:null };
      const exact = lookupTitleMatches([title],candidate);
      if (detailRestricted) {
        items.push({ ...candidate, detailOutcome:"DETAIL_FAILED" });
        continue;
      }
      if (detailCalls >= 3 || (!exact && items.length !== 0)) {
        items.push({ ...candidate, detailOutcome:exact?"BUDGET_EXHAUSTED":"SKIPPED_IRRELEVANT" });
        continue;
      }
      detailCalls++;
      // Source detail must identify the exact same HID; preserve aliases
      // and original credit spellings, never treat rank as authority.
      let details;
      try {
        details = await api("GET","/v1.0/comic/"+hid,[]);
      } catch (error) {
        const failure = detailTransportFailure(error);
        if (!failure) throw error;
        detailRestricted = failure.restricted;
        items.push({ ...candidate, detailOutcome:"DETAIL_FAILED", detailHttpStatus:failure.status });
        continue;
      }
      if (details?.comic?.hid !== hid) throw Error("MangaAll invalid API response");
      const slug = id(details.comic.slug);
      const verifiedTitle = safeText(details.comic.title);
      if (!verifiedTitle) throw Error("MangaAll invalid API response");
      items.push({
        externalWorkId:SOURCE+":"+hid,title:verifiedTitle,
        aliases:[...new Set([name,...textList(details.comic.md_titles,"title")])].filter(x=>x!==verifiedTitle).slice(0,32),
        authors:hostAuthors(Array.isArray(details.authors)?details.authors.map(row=>row?.name):[]),
        url:"https://comick.dev/comic/"+slug,language:null,
        // Verified detail identifies metadata only; never grants Reader access.
        detailOutcome:textList(details.comic.md_titles,"title").length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES",
      });
    }
    return {items,nextCursor:null};
  }
  async function chapters(input) {
    const hid=sourceId(SOURCE,input?.binding?.externalWorkId);
    const language=facet(input?.binding?.facetId);
    const prefix="comick:"+hid+":"+language+":";
    const cursor=input?.cursor;
    if(cursor!=null && (typeof cursor!=="string" || !cursor.startsWith(prefix) ||
        !/^[1-9][0-9]{0,2}$/.test(cursor.slice(prefix.length)))) throw Error("MangaAll invalid cursor");
    const page=cursor==null?1:Number(cursor.slice(prefix.length));
    if(page>MAX_PAGES) throw Error("MangaAll invalid cursor");
    const result=await api("GET","/v1.0/comic/"+hid+"/chapters",
      [["lang",language],["page",page],["limit",LIMIT]]);
    // A short final page is valid only when it accounts for the exact declared total.
    // Never mistake an incomplete last page or stale page number for terminal coverage.
    const offset=(page-1)*LIMIT;
    if (!Array.isArray(result?.chapters) ||
        !Number.isInteger(result.total) || result.total<0 || result.total>MAX_ROWS ||
        (page>1 && offset>=result.total) ||
        result.chapters.length!==Math.min(LIMIT,Math.max(0,result.total-offset))) {
      throw Error("MangaAll invalid API response");
    }
    const seen=new Set();
    const items=result.chapters.map(row=>{
      const chapter=id(row?.hid);
      if(seen.has(chapter) || row.lang!==language ||
          (row.comic_hid!=null && row.comic_hid!==hid)) throw Error("MangaAll invalid API response");
      seen.add(chapter);
      const number=chapterNumber(row.chap);
      const rawVolume=chapterNumber(row.vol);
      const volume=rawVolume!==null&&Number.isInteger(rawVolume)&&rawVolume>0?rawVolume:null;
      const title=safeText(row.title,512)||null;
      return {providerChapterId:SOURCE+":"+chapter,
        rawLabel:(volume===null?"":"Vol. "+volume+" ")+(number===null?"Unnumbered source entry":"Ch. "+number),
        rawNumber:number,...(volume===null?{}:{volume}),title,language,
        scanlationGroup:Array.isArray(row.group_name)?row.group_name.map(x=>safeText(x)).filter(Boolean).join(", ").slice(0,1024)||null:null,
        releaseDateMillis:dateMillis(row.created_at)};
    });
    const nextCursor=page*LIMIT<result.total?prefix+String(page+1):null;
    return {items,nextCursor};
  }
  async function pages() { throw Error("Comick Reader availability not verified"); }
  return Object.freeze({lookup,chapters,pages});
}
