// Offline contract over the actual extracted candidate; all records are synthetic.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = process.argv[2];
const { default: pkg } = await import(pathToFileURL(path.join(root, "main.js")).href);
const reading = pkg.reading;
const dexWork = "11111111-2222-4333-8444-555555555555";
const dexChapter = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const dotWork = "317";
const generation = "0123456789abcdef";
let facet = "en";
let foreign = false;
let fireFail = false;
const requests = [];
const reply = value => JSON.stringify({statusCode:200,body:JSON.stringify(value)});
const rawLanguage = () => foreign ? (facet === "en" ? "pt-br" : "en") : facet;
const nativeRow = () => ({
  providerChapterId:"mangadot:uploads:17",rawLabel:"Ch. 1",rawNumber:1,title:null,
  language:rawLanguage(),scanlationGroup:null,releaseDateMillis:null,
});
globalThis.tsuzuki = {
  mangaAllChapterSnapshot:{
    async start(work, language) {
      assert.equal(work,"mangadot:"+dotWork);
      assert.equal(language,facet);
      return JSON.stringify({items:[nativeRow()],nextCursor:`m1:${dotWork}:${language}:${generation}:1`});
    },
    async next(work,language,cursor) {
      assert.equal(work,"mangadot:"+dotWork);
      assert.equal(language,facet);
      assert.equal(cursor,`m1:${dotWork}:${language}:${generation}:1`);
      return JSON.stringify({items:[{...nativeRow(),providerChapterId:"mangadot:uploads:18",rawNumber:2}],nextCursor:null});
    },
  },
  http:{async request(method,raw) {
    assert.equal(method,"GET");
    const u = new URL(raw);
    requests.push(u);
    if(u.hostname==="api.mangadex.org"){
      if(u.pathname==="/manga") return reply({result:"ok",offset:0,total:1,data:[
        {id:dexWork,type:"manga",attributes:{title:{en:"Fixture"}}},
      ]});
      if(u.pathname==="/chapter"){
        assert.deepEqual(u.searchParams.getAll("translatedLanguage[]"),[facet]);
        return reply({result:"ok",offset:0,total:1,data:[{
          id:dexChapter,type:"chapter",attributes:{chapter:"1",translatedLanguage:rawLanguage()},
          relationships:[{type:"manga",id:dexWork}],
        }]});
      }
      if(u.pathname==="/chapter/"+dexChapter) return reply({result:"ok",data:{
        id:dexChapter,type:"chapter",attributes:{chapter:"1",translatedLanguage:rawLanguage()},
        relationships:[{type:"manga",id:dexWork}],
      }});
      if(u.pathname==="/at-home/server/"+dexChapter) return reply({
        result:"ok",baseUrl:"https://uploads.mangadex.org",chapter:{hash:"1234567890abcdef",data:["page.png"]},
      });
    }
    if(u.hostname==="mangadot.net"){
      if(u.pathname==="/api/search") return reply({manga_list:[{manga_id:317,title:"Fixture"}]});
      if(u.pathname==="/api/uploads/17/images") return reply({
        manga:{id:317},chapter:{id:17,language:rawLanguage()},images:[{url:"https://mangadot.net/fixture.png"}],
      });
    }
    if(u.hostname==="mangafire.to"){
      if(fireFail) return JSON.stringify({statusCode:403,body:""});
      if(u.pathname==="/api/titles"){
        assert.deepEqual(u.searchParams.getAll("languages[]"),[facet]);
        return reply({items:[{hid:"fire-fixture",title:"Fixture"}]});
      }
      if(u.pathname==="/api/titles/fire-fixture/chapters"){
        assert.equal(u.searchParams.get("language"),facet);
        const page=Number(u.searchParams.get("page"));
        return reply({items:[{id:100+page,number:page,name:"Fixture",language:rawLanguage()}],
          meta:{hasNext:page===1,lastPage:2}});
      }
      if(u.pathname==="/api/chapters/101") return reply({data:{
        id:101,mangaHid:"fire-fixture",language:rawLanguage(),
        pages:[{url:"https://mfcdn.cc/fixture.png"}],
      }});
    }
    throw Error("Unexpected fixture endpoint "+u.pathname);
  }},
};
const binding = externalWorkId => ({providerId:"app.tsuzuki.mangaall",externalWorkId,facetId:facet});
let matrix=0;
for(const language of ["en","pt-br","es","pt"]){
  facet=language;
  const lookup=await reading.lookup({titles:["Fixture"],requestedLanguage:facet});
  assert.equal(lookup.nextCursor,null);
  assert.deepEqual(lookup.items.map(x=>x.externalWorkId).sort(),[
    "mangadex:"+dexWork,"mangadot:"+dotWork,"mangafire:fire-fixture",
  ].sort());
  assert.equal(lookup.items.find(x=>x.externalWorkId==="mangafire:fire-fixture").language,facet);
  const rows=[
    ["mangadex:"+dexWork,"mangadex:"+dexChapter],
    ["mangadot:"+dotWork,"mangadot:uploads:17"],
    ["mangafire:fire-fixture","mangafire:101"],
  ];
  for(const [work,chapter] of rows){
    const b=binding(work);
    const inventory=await reading.chapters({binding:b});
    assert.equal(inventory.items[0].providerChapterId,chapter);
    assert.equal(inventory.items[0].language,facet);
    if(inventory.nextCursor!==null){
      const before=requests.length;
      await assert.rejects(reading.chapters({binding:{...b,facetId:facet==="en"?"pt-br":"en"},cursor:inventory.nextCursor}));
      assert.equal(requests.length,before);
      const tail=await reading.chapters({binding:b,cursor:inventory.nextCursor});
      assert.equal(tail.nextCursor,null);
      assert.equal(tail.items[0].language,facet);
    }
    const pages=await reading.pages({binding:b,providerChapterId:chapter});
    assert.equal(pages.type,"page_list");
    assert.equal(pages.pages.length,1);
    foreign=true;
    await assert.rejects(reading.chapters({binding:b}),/language mismatch|INVALID_SOURCE_CHAPTER/i);
    await assert.rejects(reading.pages({binding:b,providerChapterId:chapter}));
    foreign=false;
    matrix++;
  }
  fireFail=true;
  const partial=await reading.lookup({titles:["Fixture"],requestedLanguage:facet});
  assert.equal(partial.items.length,2);
  assert.ok(partial.nextCursor);
  const requestCount=requests.length;
  await assert.rejects(reading.lookup({titles:["Fixture"],requestedLanguage:facet==="en"?"pt-br":"en",
    cursor:partial.nextCursor}),/cursor/i);
  assert.equal(requests.length,requestCount);
  const failure=await reading.lookup({titles:["Fixture"],requestedLanguage:facet,cursor:partial.nextCursor});
  assert.equal(failure.lookupFailureCode,"CHALLENGE_BLOCKED");
  fireFail=false;
}
assert.equal(matrix,12);
console.log("MANGAALL_CODE12_LANGUAGE_MATRIX=PASS|pairs=12|lookup=PASS|chapters=PASS|pages=PASS|foreign_facet=DENIED|partial=PASS|OFFLINE_ONLY");
