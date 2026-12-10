import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2]??"providers/mangaall";
const load=p=>import(pathToFileURL(path.join(root,p)).href);

export async function runFixtures({createWebcomicsAdapter,createComikeyCatalogAdapter}) {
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
  for(const lang of ["en","pt-br","es"]) {
    const result=await web.lookup({titles:["Fixture"],requestedLanguage:lang});
    check(result.items[0].externalWorkId==="webcomics:"+work,"lookup");
    const binding={externalWorkId:"webcomics:"+work,facetId:lang};
    const list=await web.chapters({binding});
    check(list.items.length===1&&list.items[0].language===lang,"free only, exact facet");
    const resultPages=await web.pages({binding,providerChapterId:list.items[0].providerChapterId});
    check(resultPages.pages.length===2&&resultPages.pages[0].url==="https://img.mangaina.com/a.webp","ordered pages");
    check(calls.at(-1).body.index===1&&calls.at(-1).lang===lang,"identity and facet");
    await rejects(()=>web.pages({binding,providerChapterId:"webcomics:"+work+":"+paid}),/not available/);
  }
  await rejects(()=>web.lookup({titles:["Fixture"],requestedLanguage:"pt"}),/unsupported language/);
  const binding={externalWorkId:"webcomics:"+work,facetId:"pt-br"},providerChapterId="webcomics:"+work+":"+chapter;
  for(const [bad,re] of [["foreign",/untrusted image/],["wrong",/invalid page/],["duplicate",/invalid page/],["locked",/locked/],["nowlocked",/not available/]]) {
    mode=bad;await rejects(()=>web.pages({binding,providerChapterId}),re);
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
  check(hits.items[0].externalWorkId==="comikey:br:430","site scoped identity");
  const cb={externalWorkId:"comikey:br:430",facetId:"pt-br"};
  const list=await ck.chapters({binding:cb});
  check(list.items.length===1&&list.items[0].providerChapterId==="comikey:br:430:e1","only explicit free released episode");
  await rejects(()=>ck.chapters({binding:{...cb,facetId:"en"}}),/invalid work ID/);
  check(ck.readingReady===false,"catalog not Reader");
  await rejects(()=>ck.pages({binding:cb,providerChapterId:"comikey:br:430:e1"}),/transport unavailable/);
  return count;
}
const result=await runFixtures({
  ...(await load("modules/sources/webcomics/reading.js")),
  ...(await load("modules/sources/comikey/catalog.js")),
});
console.log("COMIKEY_WEBCOMICS_FIXTURES="+result);
