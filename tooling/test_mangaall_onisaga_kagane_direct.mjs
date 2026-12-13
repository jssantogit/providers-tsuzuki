import path from "node:path";
import {pathToFileURL} from "node:url";

async function runFixtures({createOniSagaAdapter,createKaganeCatalogAdapter}) {
  const old=globalThis.tsuzuki;
  let checks=0;
  function check(ok, label) { if(!ok)throw Error(label); checks++; }
  async function rejects(action,pattern) {
    let error;
    try {await action()} catch(e){error=e}
    check(error && pattern.test(error.message),"expected rejection: "+pattern);
    return error;
  }
  let calls=[],badPages=false,wrongLanguage=false,previewMore=false,detailFails=false,detailStatus=503,kaganeLang="pt-BR",kaganeMode="ok";
  const scopes=["en","pt-BR","pt","es"].map(language=>({language,streamId:"stream-"+language,editionId:"ed",readableUnits:1}));
  const fields=["page_count","book_id","chapter_no","title","volume_no","sort_no","group_ix","released_at"];
  globalThis.tsuzuki={http:{async request(method,url,headers,body){
    const input=body?JSON.parse(body):null;
    calls.push({method,url,input,headers:JSON.parse(headers)});
    let value;
    if(url.startsWith("https://onisaga.com/api/rpc/")){
      check(method==="POST" && input?.json,"OniSaga RPC envelope");
      const route=url.split("/api/rpc/")[1],q=input.json;
      if(route==="catalog/browse")value={items:[{slug:"fixture",title:"Fixture"}],nextCursor:null};
      else if(route==="catalog/detail"&&detailFails)return JSON.stringify({statusCode:detailStatus,body:"{}"});
      else if(route==="catalog/detail")value={slug:q.slug,canonical_title:"Fixture",credits:[{role:"author",name:"Writer"}],reading:{workId:"work",languages:scopes,groups:[]}};
      else if(route==="chapters/index")value={items:[{id:"unit",number:1,selection:{chapterId:"unit",candidates:[{id:"release",isReadable:true},{id:"locked",isReadable:false}]}}],nextCursor:previewMore?"next-page":null};
      else if(route==="chapters/select")value={items:[{chapterId:"unit",candidates:[{id:"release",isReadable:true}]}]};
      else if(route==="reader/bootstrap")value={manifest:{pages:[{ord:2,url:badPages?"https://foreign.invalid/2":"https://media.onisaga.com/2?e=9999999999"},{ord:1,url:"/1"}]}};
      else throw Error("unexpected OniSaga route");
      value={json:value};
    }else if(url.startsWith("https://kagane.moe/api/v2/")||url==="https://kagane.moe/api/integrity"){
      if(url.includes("/search/series"))value={content:[{series_id:"series",title:"Fixture"}],last:true,total_elements:1,total_pages:1};
      else if(url.includes("/books/index"))value={fields,count:2,groups:[{title:"Group"}],books:[[5,"book",1,"One",1,1,[0],100],[0,"locked",2,"Two",1,2,[],100]]};
      else if(url==="https://kagane.moe/api/integrity") {
        check(method==="POST"&&body==='""'&&input===""&&JSON.parse(headers)["Content-Type"]==="application/json","Kagane upstream JSON-string integrity request body");
        value={token:"integrity-token-1234567890",exp:1900000000};
      }
      else if(url.includes("/api/v2/books/book?intent=Read")) {
        check(method==="POST"&&body===""&&JSON.parse(headers)["Content-Type"]===undefined&&JSON.parse(headers)["x-integrity-token"]==="integrity-token-1234567890",
          "Kagane official Reader authorization header");
        if(kaganeMode==="read-denied")return JSON.stringify({statusCode:403,body:"{}"});
        value={accessToken:"access-token-1234567890",cacheUrl:"https://kstatic.to",
          manifest:{pages:Array.from({length:5},(_,i)=>({pageNumber:i+1,pageUuid:"page-"+(i+1),
            ext:i===4?null:"webp"}))}};
      }
      else if(kaganeMode==="failed")return JSON.stringify({statusCode:503,body:"{}"});
      else if(kaganeMode==="detail-denied")return JSON.stringify({statusCode:403,body:"{}"});
      else value={...(kaganeMode==="wrong-id"?{series_id:"other"}:{}),
        title:kaganeMode==="wrong-title"?"Different Work":"Fixture",
        slug:kaganeMode==="unsafe-slug"?"../foreign":"fixture",
        translated_language:wrongLanguage?"ja":kaganeLang,
        series_staff:[{role:"author",name:kaganeMode==="long-author"?"W".repeat(129):"Writer"},{role:"artist",name:"Artist"}]};
    }else throw Error("unexpected URL");
    return JSON.stringify({statusCode:200,body:JSON.stringify(value)});
  }}};
  try {
    const oni=createOniSagaAdapter();
    const normalized=await oni.lookup({titles:["Another alias","Fíxture!"],requestedLanguage:"en"});
    check(normalized.items[0].authors?.[0]==="Writer","OniSaga exact normalized alias detail");
    check(oni.readingReady===true,"OniSaga ready");
    for(const [facet,upstream] of [["en","en"],["pt-br","pt-BR"],["pt","pt"],["es","es"]]){
      const binding={externalWorkId:"onisaga:fixture",facetId:facet};
      const found=await oni.lookup({titles:["Fixture"],requestedLanguage:facet,coverageEvidenceVersion:1});
      check(found.items[0].coverageOutcome==="OBSERVED"&&found.items[0].coverageObservedCount===1,"OniSaga exact facet coverage");
      check(found.items[0].authors[0]==="Writer","OniSaga authors");
      check(calls.findLast(c=>c.url.endsWith("catalog/browse")).input.json.languages[0]===upstream,"OniSaga search language");
      const chapter=(await oni.chapters({binding})).items;
      check(chapter.length===1 && chapter[0].language===facet && chapter[0].rawNumber===1,"OniSaga readable releases only");
      check(calls.findLast(c=>c.url.endsWith("chapters/index")).input.json.lang===upstream,"OniSaga chapter language");
      const pages=await oni.pages({binding,providerChapterId:chapter[0].providerChapterId});
      check(pages.pages[0].url==="https://onisaga.com/1" && pages.pages[1].url.startsWith("https://media.onisaga.com/2"),"OniSaga ordered page URLs");
      check(calls.findLast(c=>c.url.endsWith("reader/bootstrap")).input.json.releaseId==="release","exact release");
    }
    previewMore=true;
    const previewBefore=calls.filter(c=>c.url.endsWith("chapters/index")).length;
    const preview=await oni.lookup({titles:["Fixture"],requestedLanguage:"pt-br",coverageEvidenceVersion:1});
    check(preview.items[0].coverageHasMore===true,"partial coverage is explicit");
    check(calls.filter(c=>c.url.endsWith("chapters/index")).length===previewBefore+1,"lookup coverage is bounded to one upstream page");
    previewMore=false;detailFails=true;
    const partial=await oni.lookup({titles:["Fixture"],requestedLanguage:"pt-br",coverageEvidenceVersion:1});
    check(partial.items[0].detailOutcome==="DETAIL_FAILED"&&partial.items[0].detailHttpStatus===503&&partial.items[0].coverageOutcome===undefined,"detail failure retains unverified lookup row and status");
    detailStatus=503;detailFails=false;
    const binding={externalWorkId:"onisaga:fixture",facetId:"pt-br"};
    const count=calls.filter(c=>c.url.endsWith("reader/bootstrap")).length;
    await rejects(()=>oni.pages({binding,providerChapterId:"onisaga:fixture:unit:locked"}),/work mismatch/);
    check(calls.filter(c=>c.url.endsWith("reader/bootstrap")).length===count,"no bootstrap for foreign release");
    badPages=true;
    await rejects(()=>oni.pages({binding,providerChapterId:"onisaga:fixture:unit:release"}),/untrusted image origin/);
    badPages=false;

    detailFails=true;detailStatus=403;
    const deniedBefore=calls.length;
    const oniDenied=await rejects(()=>oni.lookup({titles:["Fixture"],requestedLanguage:"pt-br",coverageEvidenceVersion:1}),/HTTP 403/);
    check(oniDenied.sourceHttpOperation==="DETAIL","OniSaga failure records exact detail operation");
    check(calls.length===deniedBefore+2,"detail access refusal stops OniSaga lookup");
    const afterDenied=calls.length;
    await rejects(()=>oni.lookup({titles:["Fixture"],requestedLanguage:"en"}),/HTTP 403/);
    check(calls.length===afterDenied,"terminal 403 suppresses repeated OniSaga requests");
    const kag=createKaganeCatalogAdapter();
    check(kag.readingReady===false,"Kagane must stay catalog-only");
    const found=await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br"});
    check(found.items[0].authors[0]==="Writer","Kagane verified authors");
    check(calls.findLast(c=>c.url.includes("/search/series")).input.content_lang[0]==="pt-BR","Kagane exact language");
    const kb={externalWorkId:"kagane:series",facetId:"pt-br"};
    const chapters=await kag.chapters({binding:kb});
    check(chapters.items.length===1 && chapters.items[0].providerChapterId==="kagane:series:book","Kagane compact chapter index and nonzero pages");
    check(chapters.items[0].scanlationGroup==="Group","Kagane group index");
    const target=await kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:series:book"});
    check(target.type==="official_reader_url" && target.url==="https://kagane.moe/series/fixture-series/reader/book","Kagane verified official reader target");
    await rejects(()=>kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:other:book"}),/source mismatch/);
    await rejects(()=>kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:series:locked"}),/work or language mismatch/);
    await rejects(()=>kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:series:.."}),/invalid API response/);

    for(const [facet,upstream] of [["en","en"],["pt-br","pt-BR"],["pt","pt"],["es","es"]]){
      kaganeLang=upstream;
      const beforeDetail=calls.filter(c=>c.url.endsWith("/series/series")).length;
      const page=await kag.lookup({titles:["Fixture"],requestedLanguage:facet,coverageEvidenceVersion:1});
      check(page.items[0].coverageOutcome==="OBSERVED"&&page.items[0].coverageObservedCount===1,"Kagane verified inventory coverage");
      check(calls.filter(c=>c.url.endsWith("/series/series")).length===beforeDetail+1,"Kagane coverage reuses verified detail");
      check(page.items[0].language===facet&&page.items[0].authors.join(",")==="Writer","Kagane exact facet and verified author only");
      check(calls.findLast(c=>c.url.includes("/search/series")).input.content_lang[0]===upstream,"Kagane exact search facet");
      check((await kag.chapters({binding:{...kb,facetId:facet}})).items[0].language===facet,"Kagane exact inventory facet");
    }
    kaganeLang="pt-BR";kaganeMode="long-author";
    const overlong=await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br",coverageEvidenceVersion:1});
    check(overlong.items[0].authors.length===0&&overlong.items[0].coverageOutcome===undefined,"Kagane rejects truncated author evidence");
    kaganeMode="wrong-title";
    const conflict=await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br"});
    check(conflict.items[0].detailOutcome==="IDENTITY_MISMATCH"&&!conflict.items[0].authors,"unrelated detail cannot establish author");
    kaganeMode="wrong-id";
    check((await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br"})).items[0].detailOutcome==="DETAIL_FAILED","contradictory series ID rejected");
    kaganeMode="failed";
    const partialKagane=await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br"});
    check(partialKagane.items[0].detailOutcome==="DETAIL_FAILED"&&partialKagane.items[0].detailHttpStatus===503,"detail failure preserves search hit and status");
    kaganeMode="detail-denied";
    const kaganeDeniedBefore=calls.length;
    const kagDenied=await rejects(()=>kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br",coverageEvidenceVersion:1}),/HTTP 403/);
    check(kagDenied.sourceHttpOperation==="DETAIL","Kagane failure records exact detail operation");
    check(calls.length===kaganeDeniedBefore+2,"detail access refusal stops Kagane lookup");
    kaganeMode="unsafe-slug";
    await rejects(()=>kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:series:book"}),/invalid API response/);
    kaganeMode="ok";
    wrongLanguage=true;
    check((await kag.lookup({titles:["Fixture"],requestedLanguage:"pt-br"})).items.length===0,"contradictory translation excluded");
    await rejects(()=>kag.officialReaderTarget({binding:kb,providerChapterId:"kagane:series:book"}),/language mismatch/);
    await rejects(()=>kag.chapters({binding:kb}),/language mismatch/);
    await rejects(()=>kag.pages({binding:kb}),/transport unavailable/);
    wrongLanguage=false;
    const kagReader=createKaganeCatalogAdapter(undefined,{allowPages:true});
    check(kagReader.readingReady===true,"Kagane native Reader adapter enabled");
    const nativePages=await kagReader.pages({binding:kb,providerChapterId:"kagane:series:book"});
    check(nativePages.type==="page_list"&&nativePages.pages.length===5,"Kagane authorized page manifest delivered");
    check(nativePages.pages[0].url==="https://kstatic.to/api/v2/books/page/original/book/page-1.webp?token=access-token-1234567890",
      "Kagane page URL stays on official CDN");
    check(nativePages.pages[0].headers.Origin==="https://kagane.moe","Kagane CDN receives official Origin");
    check(nativePages.pages[4].url.endsWith("/page-5.jxl?token=access-token-1234567890"),
      "Kagane uses upstream default JXL page format");
    const readCallsBefore=calls.filter(c=>c.url.includes("/api/v2/books/book?intent=Read")).length;
    kaganeMode="read-denied";
    const readerDenied=await rejects(()=>kagReader.pages({binding:kb,providerChapterId:"kagane:series:book"}),/HTTP 403/);
    check(readerDenied.sourceHttpOperation==="READER_ACCESS","Kagane records reader access refusal");
    check(calls.filter(c=>c.url.includes("/api/v2/books/book?intent=Read")).length===readCallsBefore+1,
      "Kagane access refusal is terminal without retry");
    kaganeMode="ok";
  }finally{globalThis.tsuzuki=old}
  return checks;
}
const root=process.argv[2]??"providers/mangaall";
const {createOniSagaAdapter}=await import(pathToFileURL(path.join(root,"modules/sources/onisaga/main.js")).href);
const {createKaganeCatalogAdapter}=await import(pathToFileURL(path.join(root,"modules/sources/kagane/catalog.js")).href);
console.log("ONISAGA_KAGANE_DIRECT=PASS "+await runFixtures({createOniSagaAdapter,createKaganeCatalogAdapter})+" checks; synthetic HTTP only");
