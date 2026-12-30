import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2]??"providers/mangaall";
const load=p=>import(pathToFileURL(path.join(root,p)).href);

export async function runFixtures({createWebcomicsAdapter,createComikeyCatalogAdapter,parseComikeySearchHtml,parseComikeyDetailHtml,lookupTitleMatches}) {
  let count=0;
  const check=(v,msg)=>{assert.ok(v,msg);count++};
  const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);count++};
  const work="a".repeat(24),chapter="b".repeat(24),paid="c".repeat(24);
  const calls=[];
  let mode="ok";
  const api=async(route,lang,body)=>{
    calls.push({route,lang,body});
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info")return {book_id:work,name:"Fixture",author:"Author"};
    if(route==="chapter/list")return {list:[
      {chapter_id:chapter,index:1,name:"Chapter 1",is_pay:mode==="nowlocked",update_time:1700000000000},
      {chapter_id:paid,index:2,name:"Chapter 2",is_pay:true,update_time:1700000000000},
    ]};
    if(route==="chapter/detail") {
      if(mode==="locked")throw Error("Webcomics chapter locked");
      return {book_id:mode==="wrong"?"d".repeat(24):work,chapter_id:chapter,
        base_url:mode==="foreign"?"https://foreign.invalid":"https://img.mangaina.com/",
        images:[{url:"a.webp"},{url:mode==="duplicate"?"a.webp":"b.webp"}]};
    }
    throw Error("unexpected route");
  };
  const web=createWebcomicsAdapter(api);
  for(const lang of ["en","pt","es"]) {
    const result=await web.lookup({titles:["Fixture"],requestedLanguage:lang,coverageEvidenceVersion:1});
    check(result.items[0].externalWorkId==="webcomics:"+work,"lookup");
    check(result.items[0].coverageOutcome==="OBSERVED"&&result.items[0].coverageObservedCount===1,"free-only coverage");
    const binding={externalWorkId:"webcomics:"+work,facetId:lang};
    const list=await web.chapters({binding});
    check(list.items.length===1&&list.items[0].language===lang,"free only, exact facet");
    const resultPages=await web.pages({binding,providerChapterId:list.items[0].providerChapterId});
    check(resultPages.pages.length===2&&resultPages.pages[0].url==="https://img.mangaina.com/a.webp","ordered pages");
    check(calls.at(-1).body.index===1&&calls.at(-1).lang===lang,"identity and facet");
    await rejects(()=>web.pages({binding,providerChapterId:"webcomics:"+work+":"+paid}),/not available/);
  }
  await rejects(()=>web.lookup({titles:["Fixture"],requestedLanguage:"pt-br"}),/unsupported language/);
  const binding={externalWorkId:"webcomics:"+work,facetId:"pt"},providerChapterId="webcomics:"+work+":"+chapter;
  for(const [bad,re] of [["foreign",/untrusted image/],["wrong",/invalid page/],["duplicate",/invalid page/],["locked",/locked/],["nowlocked",/not available/]]) {
    mode=bad;await rejects(()=>web.pages({binding,providerChapterId}),re);
  }
  const matchedDetails=[];
  const normalized=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[
      {book_id:work,name:"Café: Fixture"},
      {book_id:paid,name:"Cafe Fixture Special Edition"},
      {book_id:chapter,name:"Other Fixture"}
    ],pagination:{next:false}};
    if(route==="info"){
      matchedDetails.push(body.book_id);
      return {book_id:body.book_id,name:body.book_id===work?"Café: Fixture":"Other Fixture",author:"Author"};
    }
    throw Error("unexpected route");
  });
  const normalizedResult=await normalized.lookup({titles:["Another alias","Cafe Fixture"],requestedLanguage:"pt"});
  check(matchedDetails.join(",")===work+","+chapter,"exact normalized hit first, qualified edition excluded");
  check(normalizedResult.items[0].authors?.[0]==="Author"&&!normalizedResult.items[1].authors,"edition variants are not promoted to exact detail evidence");
  const localizedCalls=[];
  const localized=createWebcomicsAdapter(async(route,lang,body)=>{
    localizedCalls.push({route,body});
    if(route==="search")return {list:[
      {book_id:work,name:"Localized name"},{book_id:paid,name:"Unrelated one"},
      {book_id:chapter,name:"Unrelated two"},{book_id:"f".repeat(24),name:"Unrelated three"}
    ],pagination:{next:false}};
    if(route==="info")return body.book_id===work
      ? {book_id:work,name:"Fixture",author:"Author"}
      : {name:"Fixture",author:"Wrong work"};
    if(route==="chapter/list")return {list:[
      {chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}
    ],pagination:{next:false}};
    throw Error("unexpected route");
  });
  const localHits=await localized.lookup({titles:["Fixture"],requestedLanguage:"pt",coverageEvidenceVersion:1});
  check(localHits.items[0].title==="Fixture"&&localHits.items[0].aliases[0]==="Localized name",
    "localized row resolved only through exact native ID");
  check(localHits.items[0].coverageOutcome==="OBSERVED","resolved localized work receives coverage");
  check(localHits.items[1].detailOutcome==="DETAIL_FAILED"&&!localHits.items[1].aliases,
    "missing ID cannot certify changed title");
  check(localizedCalls.filter(x=>x.route==="info").length===3,"bounded non-exact detail budget");
  check(localizedCalls.filter(x=>x.route==="chapter/list").length===1,"only matching work receives coverage");
  const rankedDetails=[],rankedSamples=[];
  const rankedIds=["1","2","3","4","5"].map(x=>x.repeat(24));
  const rankedNames=new Map([
    [rankedIds[0],"Lucky Romance"],
    [rankedIds[1],"Friki Romance"],
    [rankedIds[2],"Generic Romance"],
    [rankedIds[3],"Kowloon Generic Romance Webtoon"],
    [rankedIds[4],"Unrelated title"],
  ]);
  const ranked=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:rankedIds.map(book_id=>({book_id,name:rankedNames.get(book_id)})),
      pagination:{next:false}};
    if(route==="info"){
      rankedDetails.push(body.book_id);
      return {book_id:body.book_id,
        name:body.book_id===rankedIds[3]?"Kowloon Generic Romance":rankedNames.get(body.book_id),
        author:"Writer"};
    }
    throw Error("unexpected route");
  });
  const rankedResult=await ranked.lookup({titles:["Kowloon Generic Romance"],requestedLanguage:"en",
    titleSamples:true,observeTitleSample:async sample=>rankedSamples.push(sample)});
  const rankedTarget=rankedResult.items.find(x=>x.externalWorkId==="webcomics:"+rankedIds[3]);
  check(rankedDetails[0]===rankedIds[3],
    "full query-token overlap is inspected before higher-ranked partial overlaps");
  check(rankedTarget?.title==="Kowloon Generic Romance"&&lookupTitleMatches(["Kowloon Generic Romance"],rankedTarget),
    "verified detail can reveal the exact canonical title for a localized search row");
  check(!lookupTitleMatches(["Kowloon Generic Romance"],{title:"Lucky Romance"}),
    "token overlap remains inspection-only and never admits an unrelated candidate");
  const rankedSample=rankedSamples.find(x=>x.rank===4);
  check(rankedSample?.searchFields?.includes("query_relation=TOKEN_OVERLAP overlap=3/3")&&
    rankedSample?.detailFields?.includes("book_id_identity=MATCHED"),
    "bounded samples explain ranking evidence and native detail identity");
  // A localized result outside the ordinary detail budget must be inspected
  // when its explicit original-title field suggests an exact match.
  const recoveryCalls=[];
  let recoveryMode="verified";
  const recovery=createWebcomicsAdapter(async(route,lang,body)=>{
    recoveryCalls.push({route,lang,body});
    if(route==="search")return {list:[
      ...["1","2","3","4"].map(n=>({book_id:n.repeat(24),name:"Sky Romance "+n})),
      {book_id:work,name:"Nome localizado",original_name:"Sky Romance",author:"Writer"}
    ],pagination:{next:false}};
    if(route==="info"){
      if(body.book_id!==work)return {book_id:body.book_id,name:"Unrelated title"};
      if(recoveryMode==="missing-id")return {name:"Nome localizado",original_name:"Sky Romance"};
      if(recoveryMode==="wrong-id")return {book_id:paid,name:"Nome localizado",original_name:"Sky Romance"};
      if(recoveryMode==="one-sided")return {book_id:work,name:"Nome localizado"};
      if(recoveryMode==="different-original")return {book_id:work,name:"Nome localizado",original_name:"Sky Romance II"};
      if(recoveryMode==="different-author")return {book_id:work,name:"Nome localizado",original_name:"Sky Romance",author:"Other Writer"};
      if(recoveryMode==="bad-author")return {book_id:work,name:"Nome localizado",original_name:"Sky Romance",author:["Other Writer"]};
      return {book_id:work,name:"Nome localizado",original_title:"Sky Romance"};
    }
    if(route==="chapter/list")return {list:[
      {chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}
    ],pagination:{next:false}};
    throw Error("unexpected route");
  });
  const recoveryInput={titles:["Sky Romance"],requestedLanguage:"pt",coverageEvidenceVersion:1};
  const recover=async()=>{
    recoveryCalls.length=0;
    return (await recovery.lookup(recoveryInput)).items.find(x=>x.externalWorkId==="webcomics:"+work);
  };
  const recovered=await recover();
  check(recoveryCalls.filter(x=>x.route==="info")[0].body.book_id===work&&
    recoveryCalls.filter(x=>x.route==="info").length===3,
    "corroboration hint prioritizes the localized candidate within the original request budget");
  check(recovered.aliases.includes("Sky Romance")&&lookupTitleMatches(recoveryInput.titles,recovered)&&
    recovered.authors[0]==="Writer"&&recovered.coverageOutcome==="OBSERVED",
    "matching original title across search and native detail, plus explicit search author, recovers free coverage");
  for(const bad of ["missing-id","wrong-id","one-sided","different-original"]){
    recoveryMode=bad;
    const rejected=await recover();
    check(!lookupTitleMatches(recoveryInput.titles,rejected)&&!rejected.coverageOutcome&&
      !recoveryCalls.some(x=>x.route==="chapter/list"&&x.body.book_id===work),
      "unconfirmed original title cannot admit a work: "+bad);
    if(bad==="missing-id"||bad==="wrong-id")
      check(!rejected.authors?.length,"unconfirmed native ID cannot recover a search author");
  }
  recoveryMode="different-author";
  check((await recover()).authors.join(",")==="Other Writer",
    "search credit never replaces the explicit detail credit");
  recoveryMode="bad-author";
  check(!(await recover()).authors.length,"malformed detail credit cannot be replaced by search credit");
  // Alternate queries come only from the caller's independently supplied
  // title list. No token-overlap row can create a new alias or search query.
  const variantCalls=[];
  const variants=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search"){
      variantCalls.push({word:body.word,page:body.page,lang});
      if(body.word==="Localized name")
        return {list:[{book_id:work,name:"Localized name"}],pagination:{next:false}};
      return {list:[{book_id:paid,name:"Different title"}],pagination:{next:false}};
    }
    if(route==="info")return {book_id:body.book_id,
      name:body.book_id===work?"Localized name":"Different title",author:"Author"};
    if(route==="chapter/list")return {list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}],pagination:{next:false}};
    throw Error("unexpected route");
  });
  const titles=["Native title","native-title","Localized name","Unused alternative","Out-of-budget alternative"];
  const alternateInput={titles,requestedLanguage:"pt",coverageEvidenceVersion:1};
  const initial=await variants.lookup(alternateInput);
  check(initial.nextCursor?.startsWith("q1:")&&
    !initial.items.some(item=>lookupTitleMatches(titles,item)),
    "no-match page preserves bounded alternate-title continuation without admitting overlap");
  const beforeVariant=variantCalls.length;
  await rejects(()=>variants.lookup({...alternateInput,titles:["Different title","Localized name"],cursor:initial.nextCursor}),/invalid cursor/);
  await rejects(()=>variants.lookup({...alternateInput,requestedLanguage:"en",cursor:initial.nextCursor}),/invalid cursor/);
  check(variantCalls.length===beforeVariant,"alternate continuation bound to supplied titles and facet");
  const alternateHit=await variants.lookup({...alternateInput,cursor:initial.nextCursor});
  check(alternateHit.items[0].title==="Localized name"&&alternateHit.items[0].coverageOutcome==="OBSERVED"&&
    alternateHit.nextCursor===null,"verified exact alias yields free coverage and terminates alternate lookup");
  check(variantCalls.map(c=>c.word).join("|")==="Native title|Localized name",
    "equivalent aliases deduplicated; no unrelated title query or extra alias request");
  const pagedVariantCalls=[];
  const pagedVariants=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search"){
      pagedVariantCalls.push(body.word+":"+body.page);
      return body.page===1?{list:[{book_id:work,name:"Native title"}],pagination:{next:true}}:
        {list:[{book_id:paid,name:"Other"}],pagination:{next:false}};
    }
    if(route==="info")return {book_id:body.book_id,name:body.book_id===work?"Native title":"Other"};
    throw Error("unexpected route");
  });
  const pvInput={titles:["Native title","Other alias"],requestedLanguage:"pt"};
  const pv1=await pagedVariants.lookup(pvInput);
  const pv2=await pagedVariants.lookup({...pvInput,cursor:pv1.nextCursor});
  check(pagedVariantCalls.join(",")==="Native title:1,Native title:2"&&pv2.nextCursor===null,
    "matching earlier search page suppresses needless alias expansion after terminal page");
    const samples=[],sampleCalls=[];
  const sampled=createWebcomicsAdapter(async(route,lang,body)=>{
    sampleCalls.push({route,lang,body});
    if(route==="search")return {list:[
      {book_id:work,name:"Nome localizado",original_name:"Original title",token:"NEVER_CAPTURE"},
      {book_id:paid,name:"Unrelated",aliases:["Other","https://secret.invalid"]},
      {book_id:chapter,name:"Third"},
      {book_id:"e".repeat(24),name:"Fourth"}
    ],pagination:{next:false}};
    if(route==="info")return body.book_id===work
      ? {book_id:work,name:"Localized detail",alternative_names:["Other edition"],description:"PRIVATE_BODY"}
      : {book_id:paid,name:"Unrelated",title:"authorization: PRIVATE_TOKEN"};
    throw Error("unexpected route");
  });
  const sampleInput={titles:["Original title"],requestedLanguage:"pt",titleSamples:true,
    diagnosticTitleVariants:["Original title","Nome canônico"],
    observeTitleSample:async(sample,item)=>samples.push({sample,item})};
  const sampledResult=await sampled.lookup(sampleInput);
  check(samples[0].sample.query==="Original title"&&samples[0].sample.variants.length===2,"actual query and variants");
  const sampledRow=samples.find(x=>x.sample.rank===1).sample;
  check(sampledRow.searchTitle==="Nome localizado"&&sampledRow.detailTitle==="Localized detail","source and detail names retained");
  check(sampledRow.searchFields.includes("original_name[string]=Original title")&&
    sampledRow.detailFields.includes("alternative_names[array]=Other edition"),"title field names and values retained");
  check(!JSON.stringify(samples).includes("NEVER_CAPTURE")&&!JSON.stringify(samples).includes("PRIVATE_BODY")&&
    !JSON.stringify(samples).includes("PRIVATE_TOKEN")&&!JSON.stringify(samples).includes("secret.invalid"),
    "no arbitrary JSON, credentials, descriptions or URLs");
  check(sampledResult.items[0].aliases.join(",")==="Nome localizado","unknown diagnostic fields are not editorial aliases");
  const firstCalls=sampleCalls.length;
  const firstSamples=samples.length;
  await sampled.lookup({...sampleInput,titleSamples:false});
  check(samples.length===firstSamples&&sampleCalls.length===firstCalls*2,"opt-in sampling does not add HTTP calls");
  let detailMode="missing-conflict";
  const corroborated=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info"){
      if(detailMode==="missing-conflict")return {name:"Different work",author:"Writer"};
      if(detailMode==="wrong-id")return {book_id:paid,name:"Fixture",author:"Writer"};
      if(detailMode==="long-author")return {book_id:work,name:"Fixture",author:"W".repeat(129)};
      return {name:"Fíxture!",author:"Writer"};
    }
    throw Error("unexpected route");
  });
  for(const bad of ["missing-conflict","wrong-id"]){
    detailMode=bad;
    const hit=(await corroborated.lookup({titles:["Fixture"],requestedLanguage:"en"})).items[0];
    check(hit.title==="Fixture"&&hit.detailOutcome==="DETAIL_FAILED"&&!hit.aliases,"conflicting detail cannot manufacture alias");
  }
  detailMode="long-author";
  const overlong=(await corroborated.lookup({titles:["Fixture"],requestedLanguage:"en"})).items[0];
  check(overlong.authors.length===0,"no truncated author evidence");
  detailMode="normalized";
  const corroboratedHit=(await corroborated.lookup({titles:["Fixture"],requestedLanguage:"en"})).items[0];
  check(corroboratedHit.authors[0]==="Writer","equivalent normalized title can corroborate missing response ID");
  for(const status of [401,403,429,503]){
    let detailCalls=0;
    const refused=createWebcomicsAdapter(async(route)=>{
      if(route==="search")return {list:[{book_id:work,name:"Fixture"},{book_id:paid,name:"Fixture"}],pagination:{next:false}};
      if(route==="info"){
        detailCalls++;
        const error=Error("MangaAll HTTP "+status);error.httpStatus=status;throw error;
      }
      throw Error("unexpected route");
    });
    if(status===503){
      const result=await refused.lookup({titles:["Fixture"],requestedLanguage:"en"});
      check(result.items.every(x=>x.detailOutcome==="DETAIL_FAILED"&&x.detailHttpStatus===503),"transient detail status retained");
    }else{
      await rejects(()=>refused.lookup({titles:["Fixture"],requestedLanguage:"en"}),new RegExp("HTTP "+status));
      check(detailCalls===1,"access refusal terminal within lookup");
    }
  }
  const ck=createComikeyCatalogAdapter({
    searchDocument:async({url})=>{check(url.startsWith("https://br.comikey.com/comics/"),"BR catalog");return {items:[{url:"/comics/fixture/430/",title:"Fixture"}],hasNext:false}},
    detailDocument:async()=>({name:"Fixture",link:"/comics/fixture/430/",format:2}),
    episodes:async()=>({episodes:[
      {id:"e1",number:1,title:"Episode 1",finalPrice:0,releasedAt:"2025-01-01T00:00:00Z"},
      {id:"e2",number:2,title:"Episode 2",finalPrice:3,owned:true,releasedAt:"2025-01-01T00:00:00Z"},
      {id:"e3",number:3,title:"Episode 3",releasedAt:"2025-01-01T00:00:00Z"},
      {id:"e4",number:4,title:"Episode 4",finalPrice:0,releasedAt:"2099-01-01T00:00:00Z"},
    ]}),now:()=>Date.parse("2026-12-10T00:00:00Z"),
  });
  const hits=await ck.lookup({titles:["Fixture"],requestedLanguage:"pt-br"});
  check(hits.items[0].externalWorkId==="comikey:br:430:fixture","site scoped identity");
  const cb={externalWorkId:"comikey:br:430:fixture",facetId:"pt-br"};
  const list=await ck.chapters({binding:cb});
  check(list.items.length===1&&list.items[0].providerChapterId==="comikey:br:430:e1","only explicit free released episode");
  await rejects(()=>ck.chapters({binding:{...cb,facetId:"en"}}),/invalid work ID/);
  check(ck.readingReady===false,"catalog not Reader");
  await rejects(()=>ck.pages({binding:cb,providerChapterId:"comikey:br:430:e1"}),/transport unavailable/);
  const html='<div class="series-listing" data-view="list"><ul><li><div class="series-data"><span class="title"><a href="/comics/fixture/430/">The <b>Broken</b> Ring &amp; Co</a></span></div></li></ul></div><ul class="pagination"><li class="next-page"></li></ul>';
  const detail='<html><script>const unrelated=1;</script><script id="comic" type="application/json">{"name":"The Broken Ring & Co","link":"/comics/fixture/430/","format":2,"author":[{"name":"Author"}]}</script></html>';
  const parsed=parseComikeySearchHtml(html);
  check(parsed.items[0].title==="The Broken Ring & Co"&&parsed.hasNext,"nested title and next page");
  check(parseComikeyDetailHtml(detail).author[0].name==="Author","detail JSON author");
  await rejects(async()=>parseComikeySearchHtml("<html>Unavailable</html>"),/invalid API response/);
  const httpCalls=[];
  globalThis.tsuzuki={http:{request:async(method,url,headers,body)=>{
    httpCalls.push({method,url,headers:JSON.parse(headers),body:body?JSON.parse(body):null});
    const data=url.includes("gundam.comikey.net")?JSON.stringify({episodes:[{id:"e1",number:1,title:"Episode 1",finalPrice:0,releasedAt:"2025-01-01T00:00:00Z"}]}):
      url.includes("/comics/?")?html:detail;
    return JSON.stringify({statusCode:200,body:data});
  }}};
  const first=await createComikeyCatalogAdapter().lookup({titles:["The Broken Ring & Co"],requestedLanguage:"pt-br"});
  check(first.items[0].authors[0]==="Author","real public parser transport detail enrichment");
  // Fresh instance: the work locator must survive the lookup/chapters runtime boundary.
  const persisted={externalWorkId:first.items[0].externalWorkId,facetId:"pt-br"};
  const restarted=await createComikeyCatalogAdapter().chapters({binding:persisted});
  check(restarted.items[0].rawNumber===1,"restart-safe detail locator");
  check(httpCalls.some(c=>c.url==="https://br.comikey.com/comics/fixture/430/"),"original detail route");
  check(httpCalls.some(c=>c.url.includes("gundam.comikey.net")&&c.headers.Origin==="https://br.comikey.com"),"regional inventory transport");
  globalThis.tsuzuki={http:{request:async(method,url,headers,body)=>{
    const h=JSON.parse(headers),b=JSON.parse(body);
    check(method==="POST"&&h.lang==="6"&&!h.Token,"public Webcomics Portuguese request");
    const data=url.endsWith("/chapter/list")?{list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false,update_time:1700000000000}]}:
      {base_url:"https://img.mangaina.com/",images:[{url:"a.webp"}]};
    return JSON.stringify({statusCode:200,body:JSON.stringify({code:1000,data})});
  }}};
  const delivered=await createWebcomicsAdapter().pages({binding,providerChapterId});
  check(delivered.pages[0].url==="https://img.mangaina.com/a.webp","real Webcomics transport");
  delete globalThis.tsuzuki;
  const target=await ck.officialReaderTarget({binding:cb,providerChapterId:"comikey:br:430:e1"});
  check(target.type==="official_reader_url"&&target.url==="https://br.comikey.com/read/fixture/e1/episode-1/","official URL only");
  await rejects(()=>ck.officialReaderTarget({binding:cb,providerChapterId:"comikey:br:430:e2"}),/not available/);
  await rejects(()=>ck.officialReaderTarget({binding:cb,providerChapterId:"comikey:br:431:e1"}),/not available/);
  const pagesSeen=[];
  const paginated=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route!=="chapter/list")throw Error("unexpected route");
    pagesSeen.push(body.page);
    check(body.size===200,"bounded request page");
    return body.page===1?{list:Array.from({length:200},(_,i)=>({
      chapter_id:(i+1).toString(16).padStart(24,"0"),index:i+2,name:"Chapter "+(i+2),is_pay:i!==199,
      update_time:1700000000000
    })),pagination:{next:true}}:{list:[{chapter_id:"f".repeat(24),index:1,name:"Chapter 1",is_pay:false,update_time:1700000000000}],pagination:{next:false}};
  });
  const collected=await paginated.chapters({binding});
  check(pagesSeen.join(",")==="1,2"&&collected.items.length===2&&collected.items[0].rawNumber===1,"multi-page free inventory, earliest first");
  let previewCalls=0;
  const previewOnly=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info")return {book_id:work,name:"Fixture",author:"Author"};
    if(route==="chapter/list"){
      previewCalls++;
      return {list:[{chapter_id:body.page.toString(16).padStart(24,"0"),index:body.page+1,name:"Locked "+body.page,is_pay:true}],
        pagination:{next:true}};
    }
    throw Error("unexpected route");
  });
  const unknown=await previewOnly.lookup({titles:["Fixture"],requestedLanguage:"pt",coverageEvidenceVersion:1});
  check(previewCalls===8&&unknown.items[0].coverageOutcome==="UNKNOWN"&&unknown.items[0].coverageObservedCount===undefined,
    "bounded locked preview remains unknown, not complete-empty");
  const sortCalls=[];
  const descendingPreview=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info")return {book_id:work,name:"Fixture",author:"Author"};
    if(route==="chapter/list"){
      sortCalls.push(body.sort);
      if(body.sort==="asc"){const error=Error("MangaAll HTTP 400");error.httpStatus=400;throw error;}
      return body.page===1
        ? {list:[{chapter_id:paid,index:2,name:"Locked",is_pay:true}],pagination:{next:true}}
        : {list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}],pagination:{next:false}};
    }
    throw Error("unexpected route");
  });
  const fallback=await descendingPreview.lookup({titles:["Fixture"],requestedLanguage:"pt",coverageEvidenceVersion:1});
  check(sortCalls.join(",")==="asc,desc,desc"&&fallback.items[0].coverageOutcome==="OBSERVED"&&
    fallback.items[0].coverageObservedCount===1,"documented descending preview finds older free chapters");
  const ascendingCalls=[];
  const ascendingPreview=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info")return {book_id:work,name:"Fixture",author:"Author"};
    if(route==="chapter/list"){
      ascendingCalls.push(body.sort);
      return {list:[{chapter_id:chapter,index:1,name:"Old free chapter",is_pay:false}],pagination:{next:true}};
    }
    throw Error("unexpected route");
  });
  const ascending=(await ascendingPreview.lookup({titles:["Fixture"],requestedLanguage:"pt",coverageEvidenceVersion:1})).items[0];
  check(ascendingCalls.join(",")==="asc"&&ascending.coverageOutcome==="OBSERVED"&&ascending.coverageHasMore===true,
    "ascending preview stops after the first page with public chapters");
  const noAuthor=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="search")return {list:[{book_id:work,name:"Fixture"}],pagination:{next:false}};
    if(route==="info")return {book_id:work,name:"Fixture"};
    if(route==="chapter/list")return {list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}],pagination:{next:false}};
    throw Error("unexpected route");
  });
  const noAuthorHit=(await noAuthor.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1})).items[0];
  check(noAuthorHit.coverageOutcome==="OBSERVED"&&noAuthorHit.authors.length===0,
    "coverage remains independently observable when creator metadata is absent");
  let membershipRequests=0;
  const shortRead=createWebcomicsAdapter(async(route,lang,body)=>{
    if(route==="chapter/list"){
      membershipRequests++;
      if(body.page!==1)throw Error("unnecessary later inventory request");
      return {list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}],pagination:{next:true}};
    }
    if(route==="chapter/detail")return {base_url:"https://img.mangaina.com/",images:[{url:"one.webp"}]};
    throw Error("unexpected route");
  });
  check((await shortRead.pages({binding,providerChapterId})).pages.length===1&&membershipRequests===1,"selected free chapter resolves without full inventory");
  const repeated=createWebcomicsAdapter(async()=>({list:[{chapter_id:chapter,index:1,name:"Chapter 1",is_pay:false}],pagination:{next:true}}));
  await rejects(()=>repeated.chapters({binding}),/invalid API response/);
  return count;
}
const result=await runFixtures({
  ...(await load("modules/sources/webcomics/reading.js")),
  ...(await load("modules/router.js")),
  ...(await load("modules/sources/comikey/catalog.js")),
  ...(await load("modules/sources/comikey/public-html.js")),
});
console.log("COMIKEY_WEBCOMICS_FIXTURES="+result);
