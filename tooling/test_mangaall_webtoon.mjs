import assert from "node:assert/strict";
import { createWebtoonAdapter } from "../providers/mangaall/modules/sources/webtoon/reading.js";
import { createMangaAllReading } from "../providers/mangaall/modules/router.js";

export async function runWebtoonFixtures(assert,createWebtoonAdapter,createMangaAllReading){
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
      const head=meta(listUrl(lang))+'<h1 class="subj">Fixture</h1><a class="author">Writer</a>';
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
  mode="foreign";await rejects(()=>web.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/invalid API response/);
  mode="wrong-episode";await rejects(()=>web.pages({binding,providerChapterId:binding.externalWorkId+":3"}),/invalid API response/);
  mode="wrong-work";await rejects(()=>web.chapters({binding}),/invalid API response/);
  return checks;
}
const count=await runWebtoonFixtures(assert,createWebtoonAdapter,createMangaAllReading);
console.log("WEBTOON_FIXTURES="+count);
