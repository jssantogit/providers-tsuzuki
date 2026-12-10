// Explicit opt-in public catalog preflight, not a Reader or DRM test.
import { pathToFileURL } from "node:url";
import path from "node:path";
import { createHttpBridge } from "./mangaall_live_probe_core.mjs";
import { createKaganeCatalogAdapter } from "../providers/mangaall/modules/sources/kagane/catalog.js";

const ORIGIN="https://kagane.moe";
const LANGUAGES=["en","pt-br","pt","es"];
function key(value){return typeof value==="string"?value.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase():""}
function outcome(error){
  if(Number.isInteger(error?.httpStatus)&&error.httpStatus>=100&&error.httpStatus<=599)return "http_"+error.httpStatus;
  for(let e=error,depth=0;e&&depth<4;e=e.cause,depth++){
    if(["ENOTFOUND","EAI_AGAIN"].includes(e.code))return "transport_dns";
    if(["ETIMEDOUT","UND_ERR_CONNECT_TIMEOUT"].includes(e.code)||e.name==="TimeoutError")return "transport_timeout";
    if(["ECONNRESET","ECONNREFUSED","ENETUNREACH"].includes(e.code))return "transport_connect";
    if(/^ERR_(SSL|TLS)_/.test(e.code??""))return "transport_tls";
  }
  if(error?.message==="MangaAll invalid API response")return "invalid_api_response";
  if(error?.message==="MangaAll invalid JSON")return "invalid_json";
  return "failed";
}
export async function probeFacet(adapter,title,language) {
  if(!LANGUAGES.includes(language)||typeof title!=="string"||!title.trim()||title.length>160)throw Error("Invalid probe input");
  const result={language,nativeReaderReady:false};
  let phase="lookup";
  try{
    const lookup=await adapter.lookup({titles:[title],requestedLanguage:language,cursor:null});
    if(!Array.isArray(lookup?.items))throw Error("MangaAll invalid API response");
    result.lookupCount=lookup.items.length;
    result.lookupTerminal=lookup.nextCursor===null;
    const matches=lookup.items.filter(item=>[item.title,...(item.aliases??[])].some(x=>key(x)===key(title)));
    result.exactCount=matches.length;
    // Report ambiguity rather than choosing the largest edition or merging
    // distinct source records. Never emit actual work IDs or reader URLs.
    if(matches.length!==1||!result.lookupTerminal)return {...result,outcome:matches.length>1?"ambiguous":"lookup_incomplete_or_no_match"};
    const hit=matches[0];
    if(Number.isInteger(hit.detailHttpStatus)&&hit.detailHttpStatus>=100&&hit.detailHttpStatus<=599)
      return {...result,phase:"detail",outcome:"http_"+hit.detailHttpStatus};
    if(hit.language!==language||!["VERIFIED_WITH_ALIASES","VERIFIED_NO_ALIASES"].includes(hit.detailOutcome))return {...result,outcome:"detail_unverified"};
    result.creatorCount=hit.authors?.length??0;
    phase="inventory";
    const binding={providerId:"app.tsuzuki.mangaall",facetId:language,externalWorkId:hit.externalWorkId};
    const page=await adapter.chapters({binding});
    if(!Array.isArray(page?.items)||page.items.some(x=>x.language!==language))throw Error("MangaAll invalid API response");
    result.catalogChapterCount=page.items.length;
    result.catalogTerminal=page.nextCursor===null;
    result.chapterOneObserved=page.items.some(x=>x.rawNumber===1);
    // Only catalog metadata. No chapter page URLs, tokens, media requests,
    // challenge responses, session emulation or inference of access rights.
    return {...result,outcome:"catalog_observed"};
  }catch(error){return {...result,phase,outcome:outcome(error)}}
}
async function main(){
  const [flag,title]=process.argv.slice(2);
  if(flag!=="--live"||!title||title.length>160||process.argv.length!==4){
    console.error('Use: node tooling/probe_mangaall_kagane_catalog.mjs --live "Title"');
    process.exitCode=2;return;
  }
  for(const language of LANGUAGES){
    const bridge=createHttpBridge({origin:ORIGIN,maxRequests:6,maxResponseBytes:192*1024,timeoutMs:8000});
    globalThis.tsuzuki={http:bridge};
    try{
      const result=await probeFacet(createKaganeCatalogAdapter(),title,language);
      console.log(JSON.stringify({...result,requestCount:bridge.requestCount}));
      if(/^(?:http_(?:401|403|429)|transport_)/.test(result.outcome))break;
    }finally{delete globalThis.tsuzuki;}
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
