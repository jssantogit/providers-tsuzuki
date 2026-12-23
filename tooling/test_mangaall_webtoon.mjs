import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=path.resolve(process.argv[2]??"providers/mangaall");
const {createWebtoonAdapter}=await import(pathToFileURL(path.join(root,"modules/sources/webtoon/reading.js")).href);
const {createMangaAllReading}=await import(pathToFileURL(path.join(root,"modules/router.js")).href);

export async function runWebtoonFixtures(assert,createWebtoonAdapter,createMangaAllReading,entrypoint=null){
  let checks=0;
  const check=(value,message)=>{assert.ok(value,message);checks++;};
  const rejects=async(fn,pattern)=>{await assert.rejects(fn,pattern);checks++;};
  const host="https://www.webtoons.com";
  const cdn="https://webtoon-phinf.pstatic.net";
  const path=lang=>"/"+lang+"/action/fixture";
  const listUrl=(lang,page=1)=>host+path(lang)+"/list?title_no=1571&page="+page;
  const viewer=(lang,n)=>host+path(lang)+"/episode-"+n+"/viewer?title_no=1571&episode_no="+n;
  const meta=url=>'<link rel="canonical" href="'+url.replaceAll("&","&amp;")+'">';
  const entry=(lang,n,title,locked=false)=>'<li class="_episodeItem'+(locked?' locked':'')+'" data-episode-no="'+n+'"><a href="'+viewer(lang,n).replaceAll("&","&amp;")+'"><span class="subj">'+title+'</span></a></li>';
  const binding={externalWorkId:"webtoon:en:action:fixture:1571",facetId:"en"};
  const calls=[];
  let mode="ok";
  const get=async url=>{
    calls.push(url);
    const lang=url.includes("/es/")?"es":"en";
    if(url.includes("/search?"))return '<ul class="webtoon_list"><li><a href="'+listUrl(lang)+'"><p class="title">Fixture</p></a></li><li><a href="'+host+'/'+lang+'/canvas/unrelated/list?title_no=99"><p class="title">Fixture sequel</p></a></li></ul>';
    if(url.includes("/list?")){
      if(mode==="wrong-work")return meta(host+"/en/action/other/list?title_no=99");
      const credits=mode==="credits"?'<div class="ly_creator_in _authorInnerContent"><p class="by">Written by</p><h3 class="title">Writer</h3><div class="sns_area"></div><p class="desc">Biography</p><p class="by">Art by</p>\n<h3 class="title">Artist</h3><p class="by">Original work by</p><h3 class="title">Original &amp; Co</h3><p class="by">Written by</p><h3 class="title">Writer</h3></div><p class="by">Written by</p><h3 class="title">Unrelated author</h3>':"";
      const head=meta(listUrl(lang))+'<h1 class="subj">Fixture</h1><a class="author">Writer</a>'+credits;
      if(mode==="invalid-inventory")return head+'<li class="_episodeItem" data-episode-no="3"></li>';
      if(url.endsWith("page=1"))return head+"<ul>"+entry(lang,3,lang==="es"?"Episodio 2":"Episode 2")+entry(lang,4,"Episode 3",true)+'</ul><a class="pg_next" href="'+listUrl(lang,2).replaceAll("&","&amp;")+'">Next</a>';
      return head+"<ul>"+entry(lang,2,lang==="es"?"Episodio 1":"Episode 1")+entry(lang,1,"Prologue")+"</ul>";
    }
    if(url.includes("/viewer?")){
      const n=/episode_no=(\d+)/.exec(url)[1];
      return meta(mode==="wrong-episode"?viewer(lang,99):viewer(lang,n))+'<div id="_imageList"><img data-url="'+(mode==="foreign"?"https://evil.invalid":cdn)+'/panel-a.jpg"><div><img data-url="'+cdn+'/panel-b.jpg?type=q90"></div></div><img data-url="'+cdn+'/ad.jpg">';
    }
    throw Error("unexpected URL");
  };
  const web=createWebtoonAdapter(get);
  const router=createMangaAllReading({webtoon:web},["webtoon"]);
  for(const lang of ["en","es"]){
    const result=await router.lookup({titles:["Fixture"],requestedLanguage:lang,coverageEvidenceVersion:1});
    const item=result.items[0];
    check(result.items.length===1&&item.externalWorkId==="webtoon:"+lang+":action:fixture:1571","exact source identity");
    check(item.authors[0]==="Writer"&&item.coverageObservedCount===1,"author and free preview");
    const b={externalWorkId:item.externalWorkId,facetId:lang};
    const first=await router.chapters({binding:b});
    check(first.items.length===1&&first.items[0].rawNumber===2&&first.nextCursor==="2","only free episode and native number");
    const second=await router.chapters({binding:b,cursor:first.nextCursor});
    check(second.items.length===2&&second.items[0].rawNumber===1&&second.items[1].rawNumber===null&&second.nextCursor===null,"pagination and unnumbered prologue");
    const reader=await router.pages({binding:b,providerChapterId:first.items[0].providerChapterId});
    check(reader.pages.length===2&&reader.pages[1].url===cdn+"/panel-b.jpg?type=q90","native ordered images, original URL");
    const before=calls.filter(u=>u.includes("/viewer?")).length;
    await rejects(()=>router.pages({binding:b,providerChapterId:b.externalWorkId+":4"}),/not available/);
    check(calls.filter(u=>u.includes("/viewer?")).length===before,"locked episode does not trigger viewer request");
  }
  await rejects(()=>web.lookup({titles:["Fixture"],requestedLanguage:"pt-br"}),/unsupported language/);
  await rejects(()=>web.chapters({binding:{...binding,facetId:"es"}}),/invalid work ID/);
  await rejects(()=>web.pages({binding,providerChapterId:"webtoon:en:action:other:1571:3"}),/invalid API response/);
  mode="credits";
  const withCredits=await router.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1});
  check(JSON.stringify(withCredits.items[0].authors)===JSON.stringify(["Writer","Artist","Original & Co"]),"native creator dialog keeps distinct credits; ignores unrelated roles");
  mode="foreign";await rejects(()=>web.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/invalid API response/);
  mode="wrong-episode";await rejects(()=>web.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/invalid API response/);
  mode="wrong-work";await rejects(()=>web.chapters({binding}),/invalid API response/);
  const unverified=(await web.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1})).items[0];
  check(unverified.detailOutcome==="DETAIL_FAILED"&&!unverified.authors&&!unverified.aliases&&!unverified.coverageOutcome,
    "wrong native detail cannot contribute identity or coverage evidence");
  // Two exact search hits: one malformed detail must not erase the valid one.
  const siblingCalls=[];
  const sibling=createWebtoonAdapter(async url=>{
    siblingCalls.push(url);
    if(url.includes("/search?"))return '<ul class="webtoon_list"><li><a href="'+listUrl("en")+'"><p class="title">Fixture</p></a></li>'+
      '<li><a href="'+host+'/en/action/broken/list?title_no=99"><p class="title">Fixture</p></a></li></ul>';
    if(url.includes("title_no=1571"))return meta(listUrl("en"))+'<h1 class="subj">Fixture</h1><a class="author">Writer</a><ul>'+entry("en",3,"Episode 2")+"</ul>";
    return "<html>malformed work detail</html>";
  });
  const siblings=await sibling.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1});
  check(siblings.items.length===2&&siblings.items[0].coverageOutcome==="OBSERVED"&&
    siblings.items[1].detailOutcome==="DETAIL_FAILED"&&!siblings.items[1].authors,
    "one malformed detail preserves independent verified sibling");
  const deniedCalls=[];
  const denied=createWebtoonAdapter(async url=>{
    deniedCalls.push(url);
    if(url.includes("/search?"))return '<ul class="webtoon_list"><li><a href="'+listUrl("en")+'"><p class="title">Fixture</p></a></li>'+
      '<li><a href="'+host+'/en/action/other/list?title_no=99"><p class="title">Fixture</p></a></li></ul>';
    const error=Error("MangaAll HTTP 403");error.httpStatus=403;throw error;
  });
  await rejects(()=>denied.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1}),/HTTP 403/);
  check(deniedCalls.length===2,"access denial remains terminal for entire lookup");
  // Some list layouts use an unclassed, nested page-number anchor.
  const plainNavigation=createWebtoonAdapter(async url=>{
    const page=Number(/[?&]page=(\d+)/.exec(url)[1]);
    if(page===1)return meta(listUrl("en"))+"<ul>"+entry("en",1,"Episode 1")+'</ul><a href="'+listUrl("en",2).replaceAll("&","&amp;")+'"><span>2</span></a>';
    return meta(listUrl("en"))+"<ul>"+entry("en",2,"Episode 2")+"</ul>";
  });
  const firstPlain=await plainNavigation.chapters({binding});
  check(firstPlain.nextCursor==="2","unclassed same-work page numbers preserve continuation");
  const secondPlain=await plainNavigation.chapters({binding,cursor:firstPlain.nextCursor});
  check(secondPlain.items.length===1&&secondPlain.nextCursor===null,"complete explicit terminal page");
  const unrelatedNavigation=createWebtoonAdapter(async()=>meta(listUrl("en"))+
    '<ul>'+entry("en",1,"Episode 1")+'</ul><a href="'+host+'/en/action/other/list?title_no=99&amp;page=2"><span>2</span></a>');
  check((await unrelatedNavigation.chapters({binding})).nextCursor===null,"foreign work page not treated as continuation");
  mode="invalid-inventory";
  const incomplete=await router.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1});
  const verified=incomplete.items[0];
  check(verified?.externalWorkId===binding.externalWorkId&&verified?.authors?.[0]==="Writer","verified work survives malformed inventory");
  check(verified.coverageOutcome==="FAILED"&&verified.coverageObservedCount==null&&verified.coverageHasMore==null,
    "malformed inventory is failed, not empty or complete");
  await rejects(()=>web.chapters({binding}),/invalid API response/);
  await rejects(()=>web.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/invalid API response/);
  const longCalls=[];
  const long=createWebtoonAdapter(async url=>{
    longCalls.push(url);
    if(url.includes("/list?")){
      const page=Number(/[?&]page=(\d+)/.exec(url)[1]),first=(page-1)*10+1;
      const items=Array.from({length:Math.max(0,Math.min(10,416-first))},(_,i)=>entry("en",first+i,"Episode "+(first+i)));
      return meta(listUrl("en"))+"<ul>"+items.join("")+"</ul>"+
        (page<42?'<a class="pg_next" href="'+listUrl("en",page+1).replaceAll("&","&amp;")+'">Next</a>':"");
    }
    if(url.includes("/viewer?"))return meta(viewer("en",415))+'<div id="_imageList"><img data-url="'+cdn+'/panel.jpg"></div>';
    throw Error("unexpected URL");
  });
  check((await long.pages({binding,providerChapterId:binding.externalWorkId+":415"})).pages.length===1,
    "late episode in a 415-episode work resolves through actual public row");
  check(longCalls.length===3&&longCalls[1].endsWith("page=42"),"long series membership uses bounded page hint");
  // A real provider may ignore sort=oldest. A requested older episode in a
  // long descending work must still be found by public membership, not an
  // invented viewer URL or a full re-download.
  const descendingCalls=[];
  const descending=createWebtoonAdapter(async url=>{
    descendingCalls.push(url);
    if(url.includes("/list?")){
      const page=Number(/[?&]page=(\d+)/.exec(url)[1]),first=415-(page-1)*10;
      const items=Array.from({length:Math.max(0,Math.min(10,first))},(_,i)=>entry("en",first-i,"Episode "+(first-i),first-i===2));
      return meta(listUrl("en"))+"<ul>"+items.join("")+"</ul>"+
        (page<42?'<a class="pg_next" href="'+listUrl("en",page+1).replaceAll("&","&amp;")+'">Next</a>':"");
    }
    if(url.includes("/viewer?"))return meta(viewer("en",1))+'<div id="_imageList"><img data-url="'+cdn+'/panel.jpg"></div>';
    throw Error("unexpected URL");
  });
  check((await descending.pages({binding,providerChapterId:binding.externalWorkId+":1"})).pages.length===1,
    "old episode in descending 415-episode public list resolves via exact row");
  check(descendingCalls.length===3&&descendingCalls[1].endsWith("page=42"),"descending membership uses bounded page hint");
  const beforeLocked=descendingCalls.filter(u=>u.includes("/viewer?")).length;
  await rejects(()=>descending.pages({binding,providerChapterId:binding.externalWorkId+":2"}),/not available/);
  check(descendingCalls.filter(u=>u.includes("/viewer?")).length===beforeLocked,"descending locked row never triggers viewer request");
  let repeatedCalls=0;
  const repeatedDescending=createWebtoonAdapter(async()=>{
    repeatedCalls++;
    return meta(listUrl("en"))+"<ul>"+entry("en",415,"Episode 415")+
      entry("en",414,"Episode 414")+'</ul><a class="pg_next" href="'+listUrl("en",2).replaceAll("&","&amp;")+'">Next</a>';
  });
  await rejects(()=>repeatedDescending.pages({binding,providerChapterId:binding.externalWorkId+":1"}),/invalid API response/);
  check(repeatedCalls===2,"repeated descending page fails closed without a viewer or unbounded retry");
  const contradictoryAccess=createWebtoonAdapter(async()=>meta(listUrl("en"))+"<ul>"+
    entry("en",3,"Episode 2",true)+entry("en",3,"Episode 2")+"</ul>");
  await rejects(()=>contradictoryAccess.chapters({binding}),/invalid API response/);
  const missingMarkup=createWebtoonAdapter(async()=>meta(listUrl("en"))+"<h1>Fixture</h1>");
  await rejects(()=>missingMarkup.chapters({binding}),/invalid API response/);
  const partialMarkup=createWebtoonAdapter(async()=>meta(listUrl("en"))+"<ul>"+
    entry("en",3,"Episode 2")+'<li class="_episodeItem" data-episode-no="5"><span class="subj">Episode 4</span></li></ul>');
  await rejects(()=>partialMarkup.chapters({binding}),/invalid API response/);
  const malformedEpisode=createWebtoonAdapter(async()=>meta(listUrl("en"))+"<ul>"+
    entry("en",3,"Episode 2")+'<li class="_episodeItem locked" data-episode-no="invalid"></li></ul>');
  await rejects(()=>malformedEpisode.chapters({binding}),/invalid API response/);
  const lockedViewer=createWebtoonAdapter(async url=>url.includes("/list?")
    ?meta(listUrl("en"))+"<ul>"+entry("en",3,"Episode 2")+"</ul>"
    :meta(viewer("en",3))+'<div id="_imageList" data-access="paid"><img data-url="'+cdn+'/panel.jpg"></div>');
  await rejects(()=>lockedViewer.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/public viewer unavailable/);
  if(entrypoint){
    mode="ok";
    const wire=[];
    globalThis.tsuzuki={
      log:{info:()=>{}},
      http:{request:async(method,url,headers,body)=>{
        if(!url.startsWith(host+"/"))return JSON.stringify({statusCode:403,body:""});
        wire.push({method,url,headers,body});
        check(method==="GET"&&body===null,"actual Host HTTP GET contract");
        check(JSON.parse(headers).Accept==="text/html","actual transport MIME");
        return JSON.stringify({statusCode:200,body:await get(url)});
      }}
    };
    try{
      const lookup=await entrypoint.lookup({titles:["Fixture"],requestedLanguage:"en",coverageEvidenceVersion:1,editorialEvidenceVersion:1});
      const candidate=lookup.items.find(i=>i.externalWorkId===binding.externalWorkId);
      check(candidate?.authors?.[0]==="Writer"&&candidate.coverageObservedCount===1,"actual entrypoint publishes Webtoon candidate");
      const inv=await entrypoint.chapters({binding});
      check(inv.items.length===1&&inv.nextCursor==="2","actual entrypoint public inventory");
      const result=await entrypoint.pages({binding,providerChapterId:inv.items[0].providerChapterId});
      check(result.type==="page_list"&&result.pages.length===2,"actual entrypoint native reader envelope");
      const before=wire.length;
      await rejects(()=>entrypoint.chapters({binding:{...binding,facetId:"pt-br"}}),/unsupported language/);
      check(wire.length===before,"unsupported facet never reaches network");
    }finally{delete globalThis.tsuzuki;}
  }
  return checks;
}
const {default:pkg}=await import(pathToFileURL(path.join(root,"main.js")).href);
const count=await runWebtoonFixtures(assert,createWebtoonAdapter,createMangaAllReading,pkg.reading);
console.log("WEBTOON_FIXTURES="+count);
