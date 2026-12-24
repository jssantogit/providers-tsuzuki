// Independent public/free-chapter adapter based on the documented DTOs in
// keiyoushi/extensions-source, src/all/webcomics (Apache-2.0).
// No copied credentials, local-storage extraction or paid chapter unlocking.
import { safeText, sourceId, chapterNumber } from "../mangadot/modules/http.js";
import { exactLookupTitleMatches, lookupTitleMatches } from "../../router.js";

const SOURCE = "webcomics";
const ORIGIN = "https://official-website-api.webcomicsapp.com";
const SITE = "https://webcomicsapp.com";
const LANG = Object.freeze({ en: "0", pt: "6", es: "7" });
const ID = /^[0-9a-f]{24}$/;
const ROUTES = new Set(["search", "info", "chapter/list", "chapter/detail"]);
const MAX_ROWS = 9999;
const MAX_BYTES = 40 * 1024;

function id(value) {
  if (typeof value !== "string" || !ID.test(value)) throw Error("MangaAll invalid API response");
  return value;
}
function language(facet) {
  if (!Object.hasOwn(LANG, facet)) throw Error("MangaAll unsupported language");
  return LANG[facet];
}
function bytes(value) {
  let size = 0;
  for (const c of value) {
    const n = c.codePointAt(0);
    size += n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
  }
  return size;
}
function fingerprint(rows) {
  let h = 2166136261;
  const s = JSON.stringify(rows);
  for (let i=0;i<s.length;i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8,"0");
}
function imageUrl(base, raw) {
  if (typeof base !== "string" || typeof raw !== "string" || !raw ||
      base.length + raw.length > 2048 || /[\\\x00-\x20\x7f#]/u.test(base + raw)) {
    throw Error("MangaAll untrusted image origin");
  }
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+mangaina\.com(?:\/[^?#]*)?$/u.test(base) ||
      /^[a-z][a-z0-9+.-]*:|^\/\//i.test(raw)) throw Error("MangaAll untrusted image origin");
  const url = base + raw;
  const match = /^https:\/\/(?:[a-z0-9-]+\.)+mangaina\.com(\/[^?#]+)(?:\?[^#]*)?$/u.exec(url);
  if (!match || /%(?:2e|2f|5c)/i.test(match[1]) ||
      match[1].split("/").some(x=>x==="."||x==="..")) throw Error("MangaAll untrusted image origin");
  return url;
}
export function createWebcomicsPublicTransport() {
  return async (route, facet, body) => {
    if (!ROUTES.has(route) || !body || typeof body !== "object") throw Error("MangaAll unsupported endpoint");
    const headers = {
      Accept: "application/json", "Content-Type": "application/json",
      Origin: SITE, Referer: SITE + "/", lang: language(facet),
      "User-Agent": "Tsuzuki-MangaAll/0.1 (+https://github.com/jssantogit/providers-tsuzuki)",
    };
    const response = await globalThis.tsuzuki.http.request("POST", ORIGIN + "/api/web/v4/book/" + route,
      JSON.stringify(headers), JSON.stringify(body));
    let envelope;
    try { envelope = JSON.parse(response); } catch { throw Error("MangaAll invalid HTTP response"); }
    if (!Number.isInteger(envelope?.statusCode)) throw Error("MangaAll invalid HTTP response");
    if (envelope.statusCode < 200 || envelope.statusCode >= 300) {
      const error = Error("MangaAll HTTP " + envelope.statusCode);
      error.httpStatus = envelope.statusCode; throw error;
    }
    if (typeof envelope.body !== "string" || bytes(envelope.body)>2*1024*1024) throw Error("MangaAll invalid response size");
    let result;
    try { result=JSON.parse(envelope.body); } catch { throw Error("MangaAll invalid JSON"); }
    if (!Number.isInteger(result?.code)) throw Error("MangaAll invalid API response");
    if (result.code === 1208) throw Error("Webcomics chapter locked");
    if (result.code !== 1000 || !result.data || typeof result.data!=="object") throw Error("MangaAll invalid API response");
    return result.data;
  };
}
// Diagnostic-only, bounded public title metadata. Never copy arbitrary JSON,
// descriptions, URLs, identifiers, account fields or credentials into logs.
const TITLE_FIELDS = ["title","original_name","original_title","alternate_name","alternate_names",
  "alternative_name","alternative_names","alias","aliases","subtitle","name_en","name_pt","name_es"];
function sampleText(value,max=160) {
  if(typeof value!=="string"||!value.trim()||value.length>max||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]|https?:\/\/|(?:cookie|authorization|bearer|token|password|secret|api[_ -]?key)\s*[:=]|[A-Za-z0-9_-]{48,}/iu.test(value)) return null;
  return value;
}
// Only explicit original-title fields are eligible for cross-response
// corroboration. Generic alias/subtitle fields remain diagnostic-only.
function originalNames(row) {
  return ["original_name","original_title"]
    .map(key=>sampleText(row?.[key])).filter(Boolean);
}
function corroboratedOriginalNames(row,info,work) {
  if(info?.book_id!==work)return [];
  const searchNames=originalNames(row);
  return originalNames(info).filter(name=>exactLookupTitleMatches(searchNames,name));
}
function sampleFields(row) {
  const fields=[];
  for(const key of TITLE_FIELDS) {
    if(!Object.hasOwn(row??{},key))continue;
    const value=row[key];
    const shape=Array.isArray(value)?"array":value===null?"null":typeof value;
    const values=(Array.isArray(value)?value.slice(0,2):[value]).map(v=>sampleText(v,96)).filter(Boolean);
    const entry=key+"["+shape+"]"+(values.length?"="+values.join(" / "):"");
    if(fields.concat(entry).join("; ").length>160)break;
    fields.push(entry);
  }
  return fields.join("; ")||null;
}
function appendSampleField(fields,entry) {
  return (entry+(fields?"; "+fields:"")).slice(0,160);
}
function titleTokens(value) {
  return typeof value==="string"
    ? value.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
      .split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    : [];
}
// Similarity is used ONLY to spend the bounded detail-inspection budget.
// It never changes the router's exact-title/explicit-edition admission rule.
function queryOverlap(queries,title) {
  const found=new Set(titleTokens(title));
  const candidates=(Array.isArray(queries)?queries:[queries]).map(query=>{
    const wanted=[...new Set(titleTokens(query))];
    const matched=wanted.filter(token=>found.has(token)).length;
    return {matched,total:wanted.length,coverage:wanted.length?matched/wanted.length:0,
      precision:found.size?matched/found.size:0};
  });
  return candidates.sort((a,b)=>b.coverage-a.coverage||b.precision-a.precision)[0]??
    {matched:0,total:0,coverage:0,precision:0};
}
function queryRelation(exact,qualified,score) {
  if(exact)return "EXACT";
  if(qualified)return "QUALIFIED";
  return score.matched?"TOKEN_OVERLAP":"NO_OVERLAP";
}

export function createWebcomicsAdapter(api = createWebcomicsPublicTransport()) {
  async function lookup(input) {
    const facet=input?.requestedLanguage; language(facet);
    const primary=safeText(input?.titles?.[0],160);
    if (!primary) throw Error("MangaAll missing lookup title");
    // Source-ranked results are not identity evidence. If the first supplied
    // native title yields no exact hit through its terminal search page,
    // continue with at most two independently provided alternate titles.
    // Do not invent translations, derive guesses from tokens, or query titles
    // discovered in unrelated search results.
    const queries=[primary];
    for(const raw of input.titles.slice(1)){
      if(queries.length===3)break;
      const value=typeof raw==="string"?sampleText(raw.trim()):null;
      if(value&&!exactLookupTitleMatches(queries,value))queries.push(value);
    }
    const queryKey=fingerprint([facet,...queries]);
    let variant=0,page=1,seenExact=false;
    if(input.cursor!=null){
      if(typeof input.cursor!=="string")throw Error("MangaAll invalid cursor");
      if(/^[1-9]\d*$/.test(input.cursor)){
        page=Number(input.cursor);
        // Legacy numeric cursors cannot establish whether an earlier page
        // matched; conservatively avoid alternate-query expansion thereafter.
        seenExact=page>1;
      }else{
        const match=/^q1:([a-f0-9]{8}):([0-2]):([1-9]\d?):([01])$/.exec(input.cursor);
        if(!match||match[1]!==queryKey)throw Error("MangaAll invalid cursor");
        variant=Number(match[2]);page=Number(match[3]);seenExact=match[4]==="1";
      }
      if(!Number.isInteger(page)||page<1||page>64||variant>=queries.length)
        throw Error("MangaAll invalid cursor");
    }
    const word=queries[variant];
    const sampling=input?.titleSamples===true&&typeof input.observeTitleSample==="function";
    if(sampling)await input.observeTitleSample({kind:"query",query:sampleText(word),page,
      variants:(Array.isArray(input.diagnosticTitleVariants)?input.diagnosticTitleVariants:[])
        .slice(0,6).map(v=>sampleText(v)).filter(Boolean)});
    const data=await api("search",facet,{word,page,size:20});
    if (!Array.isArray(data?.list)||data.list.length>20||typeof data.pagination?.next!=="boolean"||
        (data.pagination.next&&!data.list.length)) throw Error("MangaAll invalid API response");
    const seen=new Set(),items=[];
    let details=0,previews=0,nonExactDetails=0,samples=0;
    const MAX_DETAIL_ENRICHMENTS=3,MAX_NON_EXACT_DETAIL_ENRICHMENTS=3;
    // Search can return localized names. Enrich a bounded number of non-exact
    // results to discover source-attested names; never treat search rank as identity.
    const ordered=data.list.map((row,index)=>{
      const exact=exactLookupTitleMatches(input.titles,row?.name);
      const qualifiedEdition=!exact&&lookupTitleMatches(input.titles,{title:row?.name});
      // An explicit original-title hint can prioritize inspection, but it
      // is not returned as an alias until the detail response corroborates it.
      const originalHint=originalNames(row).some(name=>exactLookupTitleMatches(input.titles,name));
      const overlap=queryOverlap(input.titles,row?.name);
      return {row,index,exact,qualifiedEdition,originalHint,overlap};
    }).sort((a,b)=>Number(b.exact)-Number(a.exact)||
      Number(b.originalHint)-Number(a.originalHint)||
      b.overlap.coverage-a.overlap.coverage||b.overlap.precision-a.overlap.precision||a.index-b.index);
    for(const entry of ordered) {
      const row=entry.row;
      const work=id(row?.book_id),title=safeText(row?.name,160);
      if (!title||seen.has(work)) throw Error("MangaAll invalid API response");
      seen.add(work);
      const item={externalWorkId:SOURCE+":"+work,title,language:null};
      const rank=data.list.indexOf(row)+1;
      let detailSample=null,detailFields=null;
      const exact=entry.exact;
      const qualifiedEdition=entry.qualifiedEdition;
      const relation=queryRelation(exact,qualifiedEdition,entry.overlap);
      if(details<MAX_DETAIL_ENRICHMENTS&&
          (exact||(!qualifiedEdition&&nonExactDetails<MAX_NON_EXACT_DETAIL_ENRICHMENTS))) {
        details++;
        if(!exact)nonExactDetails++;
        try {
          const info=await api("info",facet,{book_id:work});
          const detailName=typeof info?.name==="string"?info.name.trim():"";
          const detailIdentity=info?.book_id==null?"MISSING":
            info.book_id===work?"MATCHED":"MISMATCHED";
          if(sampling){
            detailSample=sampleText(info?.name);
            detailFields=appendSampleField(sampleFields(info),"book_id_identity="+detailIdentity);
          }
          // Missing response identity cannot corroborate a different title.
          // Do not manufacture an alias or truncate a creator into evidence.
          if(!detailName||detailName.length>160||(info.book_id!=null&&info.book_id!==work)||
              (info.book_id==null&&!exactLookupTitleMatches([title],detailName)))
            throw Error("MangaAll invalid API response");
          item.title=detailName;
          item.aliases=[...new Set([title,...corroboratedOriginalNames(row,info,work)])]
            .filter(name=>name!==item.title);
          const rawAuthor=typeof info.author==="string"?info.author.trim():"";
          // Recover an explicit search credit only if details independently
          // confirm the native ID and do not supply a credit of their own.
          // Never replace a malformed or contradictory detail credit.
          const searchAuthor=info.book_id===work&&
            (info.author==null||(typeof info.author==="string"&&!rawAuthor))
            ? sampleText(typeof row.author==="string"?row.author.trim():null,128) : null;
          const author=rawAuthor.length<=128?(rawAuthor||searchAuthor||""):"";
          // One unsplit author string is an observational hint, not a
          // fabricated list of independent author identities.
          item.authors=author?[author]:[];
          item.detailOutcome=item.aliases.length?"VERIFIED_WITH_ALIASES":"VERIFIED_NO_ALIASES";
        } catch(error) {
          // Authentication, access refusal and rate limiting are terminal for
          // this invocation. Do not repeat requests to other works on denial.
          if([401,403,429].includes(error?.httpStatus))throw error;
          item.detailOutcome="DETAIL_FAILED";
          if(Number.isInteger(error?.httpStatus)&&error.httpStatus>=100&&error.httpStatus<=599)
            item.detailHttpStatus=error.httpStatus;
        }
      }
      if(sampling&&samples<9&&(rank<=5||item.detailOutcome)) {
        samples++;
        const searchFields=appendSampleField(sampleFields(row),
          "query_relation="+relation+" overlap="+entry.overlap.matched+"/"+entry.overlap.total);
        await input.observeTitleSample({kind:"candidate",page,rank,searchTitle:sampleText(row?.name),
          detailTitle:detailSample,searchFields,detailFields,
          detailOutcome:item.detailOutcome??"NOT_QUERIED"},item);
      }
      if(input.coverageEvidenceVersion===1&&previews<2&&
          lookupTitleMatches(input.titles,item)&&
          ["VERIFIED_WITH_ALIASES","VERIFIED_NO_ALIASES"].includes(item.detailOutcome)) {
        previews++;
        try {
          // Prefer the oldest chapters, which are more likely to remain public.
          // If ascending sort is rejected, fall back to descending. Stop after
          // the first page containing free rows, within an eight-page budget.
          const {rows,more}=await earlyInventory(work,facet,8,true),preview=rows.slice(0,200);
          const numbers=preview.map(row=>Math.round(row.rawNumber*1000));
          if(preview.length) {
            item.coverageOutcome="OBSERVED";
            item.coverageObservedCount=preview.length;
            item.coverageHasMore=more||rows.length>preview.length;
            if(numbers.length) {
              item.coverageMinMilli=Math.min(...numbers);
              item.coverageMaxMilli=Math.max(...numbers);
            }
          } else if(more) item.coverageOutcome="UNKNOWN";
          else {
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
    if(data.pagination.next&&page===64)throw Error("MangaAll lookup cursor budget exhausted");
    seenExact ||= items.some(item=>exactLookupTitleMatches(input.titles,item.title)||
      (item.aliases??[]).some(alias=>exactLookupTitleMatches(input.titles,alias)));
    let nextCursor=null;
    if(data.pagination.next){
      nextCursor=queries.length===1?String(page+1):"q1:"+queryKey+":"+variant+":"+(page+1)+":"+(seenExact?"1":"0");
    }else if(!seenExact&&variant+1<queries.length){
      nextCursor="q1:"+queryKey+":"+(variant+1)+":1:0";
    }
    return {items,nextCursor};
  }
  async function inventory(work,facet,pageLimit=50,sort="desc",selectedId=null,stopAfterFirstFree=false) {
    language(facet);
    // The Host's HTTP broker caps response bodies at 192 KiB. Request
    // bounded pages rather than a single 9999-row response.
    const seen=new Set(),rows=[];
    const size=200;
    let complete=false,selectedFound=false;
    for(let page=1;page<=pageLimit;page++) {
      const data=await api("chapter/list",facet,{book_id:work,page,size,sort});
      if(!Array.isArray(data?.list)||data.list.length>size||
          (data.book_id!=null&&data.book_id!==work)||
          (data.pagination?.next!=null&&typeof data.pagination.next!=="boolean")||
          (data.pagination?.next===true&&!data.list.length))
        throw Error("MangaAll invalid API response");
      for(const item of data.list) {
      const chapter=id(item?.chapter_id);
      if(seen.has(chapter)||typeof item.is_pay!=="boolean"||
        !Number.isSafeInteger(item.index)||item.index<0||
        (item.book_id!=null&&item.book_id!==work)) throw Error("MangaAll invalid API response");
      seen.add(chapter);
      if(seen.size>MAX_ROWS)throw Error("MangaAll inventory budget exhausted");
      if(item.is_pay)continue; // Explicitly exclude paid chapters from anonymous reading.
      const n=chapterNumber(item.index),title=safeText(item.name,512);
      if(n===null||n>1000000||!title)throw Error("MangaAll invalid API response");
      const date=Number.isSafeInteger(item.update_time)&&item.update_time>0?
        (item.update_time<100000000000?item.update_time*1000:item.update_time):null;
      rows.push({providerChapterId:SOURCE+":"+work+":"+chapter,
        rawLabel:title,rawNumber:n,title,language:facet,scanlationGroup:null,
        releaseDateMillis:date,sourceIndex:item.index});
      }
      if(stopAfterFirstFree&&rows.length) {
        complete=data.pagination?.next===false||
          (data.pagination?.next==null&&data.list.length<size);
        break;
      }
      if(data.pagination?.next===false||(data.pagination?.next==null&&data.list.length<size)){
        complete=true;break;
      }
      // Reader resolution needs exact membership, not a fresh complete
      // snapshot of every chapter. Validate every row on the matching page.
      if(selectedId!==null&&rows.some(row=>row.providerChapterId===selectedId)) {
        selectedFound=true;break;
      }
    }
    if(!complete&&!selectedFound&&pageLimit===50)throw Error("MangaAll inventory budget exhausted");
    rows.sort((a,b)=>a.rawNumber-b.rawNumber||a.providerChapterId.localeCompare(b.providerChapterId));
    return {rows,more:!complete};
  }
  async function earlyInventory(work,facet,pageLimit,stopAfterFirstFree=false) {
    try {
      return await inventory(work,facet,pageLimit,"asc",null,stopAfterFirstFree);
    } catch(error) {
      // Ascending inventory is an optional upstream sort. Fall back only for
      // explicit invalid-parameter responses; access denials remain terminal.
      if(![400,422].includes(error?.httpStatus))throw error;
      return inventory(work,facet,pageLimit,"desc",null,stopAfterFirstFree);
    }
  }
  async function chapters(input) {
    const work=id(sourceId(SOURCE,input?.binding?.externalWorkId)),facet=input.binding.facetId;
    const {rows}=await inventory(work,facet),hash=fingerprint(rows),prefix="w1:"+work+":"+facet+":";
    let offset=0;
    if(input.cursor!=null) {
      if(typeof input.cursor!=="string"||!input.cursor.startsWith(prefix))throw Error("MangaAll invalid cursor");
      const match=/^([a-f0-9]{8}):([1-9][0-9]{0,4})$/.exec(input.cursor.slice(prefix.length));
      if(!match||match[1]!==hash||Number(match[2])>=rows.length)throw Error("MangaAll inventory changed");
      offset=Number(match[2]);
    }
    const items=[];let used=0;
    while(offset+items.length<rows.length&&items.length<100) {
      const {sourceIndex,...row}=rows[offset+items.length],size=bytes(JSON.stringify(row))+1;
      if(size>MAX_BYTES)throw Error("MangaAll invalid response size");
      if(used+size>MAX_BYTES)break;
      items.push(row);used+=size;
    }
    const next=offset+items.length;
    return {items,nextCursor:next<rows.length?prefix+hash+":"+next:null};
  }
  async function pages(input) {
    const work=id(sourceId(SOURCE,input?.binding?.externalWorkId)),facet=input.binding.facetId;
    const prefix=SOURCE+":"+work+":";
    if(typeof input.providerChapterId!=="string"||!input.providerChapterId.startsWith(prefix))
      throw Error("MangaAll chapter source mismatch");
    const chapter=id(input.providerChapterId.slice(prefix.length));
    const row=(await inventory(work,facet,50,"desc",input.providerChapterId)).rows.find(x=>x.providerChapterId===input.providerChapterId);
    if(!row)throw Error("Webcomics chapter not available for anonymous reading");
    const data=await api("chapter/detail",facet,{book_id:work,chapter_id:chapter,index:row.sourceIndex});
    if((data?.book_id!=null&&data.book_id!==work)||(data?.chapter_id!=null&&data.chapter_id!==chapter)||
        !Array.isArray(data?.images)||data.images.length===0||data.images.length>5000)
      throw Error("MangaAll invalid page metadata");
    const seen=new Set();
    const pages=data.images.map(image=>{
      const url=imageUrl(data.base_url,image?.url);
      if(seen.has(url))throw Error("MangaAll invalid page metadata");
      seen.add(url);return {url,headers:{Referer:SITE+"/"}};
    });
    if(bytes(JSON.stringify(pages))>MAX_BYTES)throw Error("MangaAll invalid response size");
    return {type:"page_list",pages};
  }
  // Development entrypoint only. Actual free-reader smoke and publication remain pending.
  return Object.freeze({lookup,chapters,pages,readingReady:true});
}
