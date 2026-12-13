import { safeText, sourceId, chapterNumber, dateMillis, trustedImageUrl } from "../mangadot/modules/http.js";
import { lookupTitleMatches } from "../../router.js";

const SOURCE = "mangaball";
const ORIGIN = "https://mangaball.net";
const FACETS = new Set(["en","pt-br","pt","es"]);
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_ROWS = 16000;
const MAX_PAGE_BYTES = 40 * 1024;
const MAX_PAGE_ROWS = 100;

function facet(value) {
  if (!FACETS.has(value)) throw Error("MangaAll unsupported language");
  return value;
}
function sourceLanguage(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw Error("MangaAll invalid chapter language");
  const language = raw.trim().toLowerCase();
  // The European Portuguese alias is explicit, never infer pt from pt-br.
  return language === "pt-pt" ? "pt" : language;
}
function cleanId(value) {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === "string" && ID.test(id) ? id : null;
}
function requireId(value) {
  const id = cleanId(value);
  if (id === null) throw Error("MangaAll invalid API response");
  return id;
}
function bytes(value) {
  let count = 0;
  for (const point of value) {
    const n = point.codePointAt(0);
    count += n <= 0x7f ? 1 : n <= 0x7ff ? 2 : n <= 0xffff ? 3 : 4;
  }
  return count;
}
// Non-authoritative mutable-inventory fingerprint. Continuations only
// survive an identical response; never use this as an editorial proof.
function fingerprint(items) {
  let hash = 2166136261;
  const text = JSON.stringify(items);
  for (let i=0;i<text.length;i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8,"0");
}
function aliases(record) {
  if (record.alternateName == null) return [];
  if (!Array.isArray(record.alternateName)) throw Error("MangaAll invalid API response");
  return [...new Set(record.alternateName.map(x => safeText(x)).filter(Boolean))].slice(0,32);
}
function authors(record, searchRecord) {
  // Both records refer to the same verified native ID. Only the already
  // supported explicit author relationship can supply names; never use a
  // description, uploader, scanlation group, or unverified title match.
  const detail = record.author;
  const search = searchRecord.author;
  const from = value => Array.isArray(value) ? hostAuthors(value.map(x => x?.name)) : [];
  if (detail == null) return from(search);
  const names = from(detail);
  if (!names.length) return [];
  // If both endpoints publish complete but contradictory creator lists,
  // retain the title and withhold creator evidence until reconciled.
  const other = from(search);
  if (other.length) {
    const keys = new Set(names.map(x=>x.normalize("NFC").toLowerCase()));
    if (other.some(x=>!keys.has(x.normalize("NFC").toLowerCase()))) return [];
  }
  return names;
}
function exactPagination(data,page,limit) {
  const paging = data?.pagination;
  const current = paging?.current_page ?? paging?.page;
  const last = paging?.last_page ?? paging?.total_pages;
  if ((data?.code != null && data.code !== 200) || !Array.isArray(data?.data) ||
      !Number.isInteger(current) || !Number.isInteger(last) || current !== page ||
      last < 0 || last > 32 || data.data.length > limit ||
      (page < last && data.data.length === 0) ||
      (last === 0 && data.data.length !== 0) || (page > Math.max(1,last))) {
    throw Error("MangaAll invalid API response");
  }
  return page < last ? String(page+1) : null;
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
  if (status === null || !([301,400,401,403,404,408,410,422,429].includes(status) || (status >= 500 && status <= 599))) return null;
  return { status, restricted: [301,401,403,429].includes(status) };
}
export function createMangaBallAdapter(api, { allowPages = false } = {}) {
  if (typeof api !== "function") throw Error("MangaBall transport required");

  function requestInventory(workId) {
    return api("POST","/api/v1/chapter/chapter-listing-by-title-id",[],{title_id:workId});
  }

  function parseInventory(data,workId,language) {
    if (data?.code != null && data.code !== 200) throw Error("MangaAll invalid API response");
    const grouped=Array.isArray(data?.ALL_CHAPTERS);
    const rows=grouped?data.ALL_CHAPTERS:data?.data;
    if (!Array.isArray(rows) || rows.length>MAX_ROWS) throw Error("MangaAll invalid API response");
    const items=[],seen=new Set();
    let scanned=0;
    function add(row,parent) {
      if (++scanned>MAX_ROWS) throw Error("MangaAll invalid API response");
      if (row?.title_id != null && String(row.title_id)!==workId) throw Error("MangaAll work mismatch");
      if (sourceLanguage(row?.language ?? row?.lang)!==language) return;
      const chapter=requireId(row?.id);
      if (seen.has(chapter)) throw Error("MangaAll invalid chapter identity");
      seen.add(chapter);
      const numeric=parent?parent.number_float??parent.number:row?.number;
      const raw=typeof numeric==="string"?numeric.replace(/^ch\.\s*/i,"").trim():numeric;
      const number=chapterNumber(raw);
      const name=safeText(row?.name??parent?.title,1000)||null;
      const volume=chapterNumber(parent?.volume??row?.volume);
      const validVolume=volume!==null&&Number.isInteger(volume)&&volume>0?volume:null;
      const label=(validVolume===null?"":"Vol. "+validVolume+" ")+(number===null?(name||"Unnumbered source entry"):"Ch. "+number+(name?" - "+name:""));
      items.push({providerChapterId:SOURCE+":"+chapter,rawLabel:label,rawNumber:number,
        ...(validVolume===null?{}:{volume:validVolume}),title:name,language,
        scanlationGroup:safeText(row?.group?.name,160)||null,
        releaseDateMillis:dateMillis(row?.created_at??parent?.created_at)});
    }
    for(const row of rows) {
      if(grouped) {
        if(!Array.isArray(row?.translations)||row.translations.length>64) throw Error("MangaAll invalid API response");
        for(const translation of row.translations) add(translation,row);
      } else add(row,null);
    }
    return items;
  }

  async function inventory(workId,language) {
    return parseInventory(await requestInventory(workId),workId,language);
  }

  async function lookup(input) {
    const language=facet(input?.requestedLanguage);
    const title=safeText(input?.titles?.[0],256);
    if(!title) throw Error("MangaAll missing lookup title");
    const cursor=input?.cursor;
    if(cursor!=null&&(typeof cursor!=="string"||! /^[1-9][0-9]?$/.test(cursor))) throw Error("MangaAll invalid cursor");
    const page=cursor==null?1:Number(cursor);
    if(page>32) throw Error("MangaAll invalid cursor");
    const data=await api("GET","/api/v1/title/search-advanced",[
      ["keyword",title],["page",page],["limit",24],["tag_mode","AND"],["adult_mode","no_18"],
    ]);
    const nextCursor=exactPagination(data,page,24);
    const seen=new Set(),items=[];
    let detailsUsed=0,detailRestricted=false;
    const coverageCandidates=[];
    // Exact source names receive the bounded enrichment budget before unrelated hits.
    const ordered=[...data.data].sort((a,b)=>Number(lookupTitleMatches([title],{title:b?.name,aliases:aliases(b??{})}))-
      Number(lookupTitleMatches([title],{title:a?.name,aliases:aliases(a??{})})));
    for(const row of ordered) {
      const id=cleanId(row?.id),name=safeText(row?.name,160);
      if(!id||!name) throw Error("MangaAll invalid API response");
      if(seen.has(id)) throw Error("MangaAll invalid API response");
      seen.add(id);
      const item={externalWorkId:SOURCE+":"+id,title:name,aliases:aliases(row),url:ORIGIN+"/title-detail/"+id,language:null};
      const exact=lookupTitleMatches([title],item);
      if(detailRestricted) {
        if(input?.diagnosticsVersion===1||input?.diagnosticsVersion===2) item.detailOutcome="DETAIL_FAILED";
        items.push(item);
        continue;
      }
      if(detailsUsed<3&&(exact||items.length===0)) {
        detailsUsed++;
        let detail;
        try {
          detail=await api("GET","/api/v1/title/detail/"+id);
        } catch(error) {
          const failure=detailTransportFailure(error);
          // A rejected transport promise cannot establish detail identity. Keep the
          // search candidate, but stop enrichment on unknown/terminal failures.
          detailRestricted=!failure||failure.restricted;
          if(input?.diagnosticsVersion===1||input?.diagnosticsVersion===2) {
            item.detailOutcome="DETAIL_FAILED";
            if(failure) item.detailHttpStatus=failure.status;
          }
          items.push(item);
          continue;
        }
        const record=detail?.data;
        if((detail?.code!=null&&detail.code!==200)||String(record?.id)!==id||!safeText(record?.name)) {
          throw Error("MangaAll invalid API response");
        }
        const detailTitle=typeof record.name==="string"?record.name.trim():"";
        if(detailTitle.length>160) throw Error("MangaAll invalid API response");
        // Both names and alias sets came from the same attested native ID.
        item.aliases=[...new Set([item.title,...item.aliases,...aliases(record)])]
          .filter(name=>name!==detailTitle).slice(0,32);
        item.title=detailTitle;
        if(input?.diagnosticsVersion===1||input?.diagnosticsVersion===2) {
          item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
        }
        if(input?.editorialEvidenceVersion===1||input?.diagnosticsVersion===2) item.authors=authors(record,row);
        if(input?.coverageEvidenceVersion===1&&lookupTitleMatches([title],item)) {
          coverageCandidates.push({item,id});
        }
      } else if(input?.diagnosticsVersion===1||input?.diagnosticsVersion===2) {
        item.detailOutcome=exact?"BUDGET_EXHAUSTED":"SKIPPED_IRRELEVANT";
      }
      items.push(item);
    }
    // Observe coverage independently of creator availability. Prioritize a
    // verified candidate with creators, but never infer creators from chapters.
    // At most one preview per lookup; no new request after a terminal/unknown failure.
    if(!detailRestricted&&coverageCandidates.length) {
      const {item,id}=coverageCandidates.find(x=>x.item.authors?.length)??coverageCandidates[0];
      let response;
      try {
        response=await requestInventory(id);
      } catch(error) {
        // Preserve independently verified title and creators without granting coverage.
        item.coverageOutcome="FAILED";
        return {items,nextCursor};
      }
      // Validation is outside transport recovery; conflicting IDs and malformed
      // rows must still fail closed, not masquerade as a usable inventory.
      const rows=parseInventory(response,id,language);
      const numbers=rows.slice(0,200).map(x=>x.rawNumber).filter(x=>x!==null).map(x=>Math.round(x*1000));
      item.coverageOutcome=rows.length?"OBSERVED":"EMPTY";
      item.coverageObservedCount=Math.min(rows.length,200);
      item.coverageHasMore=rows.length>200;
      if(numbers.length) {
        item.coverageMinMilli=Math.min(...numbers);
        item.coverageMaxMilli=Math.max(...numbers);
      }
    }
    return {items,nextCursor};
  }

  async function chapters(input) {
    const work=sourceId(SOURCE,input?.binding?.externalWorkId);
    const language=facet(input?.binding?.facetId);
    const prefix="b1:"+work+":"+language+":";
    let offset=0,expected=null;
    if(input?.cursor!=null) {
      if(typeof input.cursor!=="string"||!input.cursor.startsWith(prefix)) throw Error("MangaAll invalid cursor");
      const match=/^([a-f0-9]{8}):([1-9][0-9]{0,4})$/.exec(input.cursor.slice(prefix.length));
      if(!match||Number(match[2])>=MAX_ROWS) throw Error("MangaAll invalid cursor");
      expected=match[1];offset=Number(match[2]);
    }
    const items=await inventory(work,language),generation=fingerprint(items);
    if(expected!==null&&(generation!==expected||offset>=items.length)) throw Error("MangaAll inventory changed");
    const page=[];
    let used=0;
    for(let index=offset;index<items.length&&page.length<MAX_PAGE_ROWS;index++) {
      const size=bytes(JSON.stringify(items[index]))+1;
      if(size>MAX_PAGE_BYTES) throw Error("MangaAll invalid response size");
      if(used+size>MAX_PAGE_BYTES) break;
      page.push(items[index]);used+=size;
    }
    const next=offset+page.length;
    return {items:page,nextCursor:next<items.length?prefix+generation+":"+next:null};
  }

  async function pages(input) {
    if(!allowPages) throw Error("MangaBall Reader not authorized");
    const work=sourceId(SOURCE,input?.binding?.externalWorkId);
    const language=facet(input?.binding?.facetId);
    const chapter=sourceId(SOURCE,input?.providerChapterId);
    const response=await api("GET","/api/v1/chapter-detail",[["chapter_id",chapter]]);
    const record=response?.data?.chapter;
    if((response?.code!=null&&response.code!==200)||!record) throw Error("MangaAll invalid API response");
    if(record.id!=null&&String(record.id)!==chapter) throw Error("MangaAll chapter identity mismatch");
    if(record.title_id!=null&&String(record.title_id)!==work) throw Error("MangaAll work mismatch");
    const declared=record.language??record.lang;
    if(declared!=null&&sourceLanguage(declared)!==language) throw Error("MangaAll chapter language mismatch");
    if(record.title_id==null||declared==null||record.id==null) {
      // All three identities must be established. No cross-work or language
      // fallback, even when the detail endpoint omits nullable fields.
      const rows=await inventory(work,language);
      if(!rows.some(x=>x.providerChapterId===SOURCE+":"+chapter)) throw Error("MangaAll work or language mismatch");
    }
    if(!Array.isArray(record.pages)||record.pages.length===0||record.pages.length>5000) throw Error("MangaAll invalid page metadata");
    const seen=new Set();
    const result=record.pages.map(raw=>{
      const url=trustedImageUrl(raw,ORIGIN);
      if(seen.has(url)) throw Error("MangaAll duplicate page");
      seen.add(url);
      return {url,headers:{Origin:ORIGIN,Referer:ORIGIN+"/"}};
    });
    if(bytes(JSON.stringify(result))>MAX_PAGE_BYTES) throw Error("MangaAll invalid response size");
    return {type:"page_list",pages:result};
  }
  return Object.freeze({lookup,chapters,pages,readingReady:allowPages===true});
}
