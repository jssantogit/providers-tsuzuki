import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = process.argv[2];
const load = name => import(pathToFileURL(path.join(root,name)).href);
const dot = await load("modules/sources/mangadot/modules/mangadot.js");
const dex = await load("modules/sources/mangadex/modules/mangadex.js");
const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const artist = "11111111-2222-4333-8444-555555555555";
const cid = "aaaaaaaa-bbbb-4ccc-8ddd-111111111111";
let mode = "dot", detailCalls = 0, responseRows = [];
const work = { manga_id: 131, title: "Example" };
const url = "https://mangadot.net/manga/131";
const chapter = (key, externalUrl, chapterNumber) => ({
  type:"chapter",id:key,attributes:{translatedLanguage:"en",chapter:chapterNumber,externalUrl},
  relationships:[{type:"manga",id}],
});
function reply(data){return JSON.stringify({statusCode:200,body:JSON.stringify(data)});}
globalThis.tsuzuki = {
  http:{
    async request(method, raw){
      assert.equal(method,"GET");
      const u=new URL(raw);
      if(mode==="dot"){
        assert.equal(u.origin,"https://mangadot.net");
        const page=Number(u.searchParams.get("page"));
        return reply({manga_list:[work],pagination:{current_page:page,total_pages:80}});
      }
      assert.equal(u.origin,"https://api.mangadex.org");
      if(u.pathname==="/manga") return reply({result:"ok",data:[{type:"manga",id,attributes:{title:{en:"Example"}}}],offset:0,total:1});
      if(u.pathname==="/manga/"+id){
        assert.deepEqual(u.searchParams.getAll("includes[]"),["author","artist"]);
        return reply({result:"ok",data:{type:"manga",id,attributes:{title:{en:"Example"}},relationships:[{type:"artist",id:artist,attributes:{name:"Illustrator"}}]}});
      }
      assert.equal(u.pathname,"/chapter");
      assert.equal(u.searchParams.get("limit"),"50");
      return reply({result:"ok",data:responseRows,offset:0,total:responseRows.length});
    },
    async getResource(raw){assert.equal(raw,url);detailCalls++;return "fixture";}
  },
  dom:{async selectText(handle,selector){
    assert.equal(handle,"fixture");
    assert.equal(selector,"script[type=application/ld+json]");
    return JSON.stringify({"@type":"ComicSeries",url,name:"Example",alternateName:["Original Example"],author:{"@type":"Person",name:"Writer"}});
  }}
};
let p=await dot.lookup({titles:["Example"],cursor:"32"});
assert.equal(p.nextCursor,"33");
assert.equal(detailCalls,0);
await assert.rejects(dot.lookup({titles:["Example"],cursor:"33"}),/bounded source search/);
p=await dot.lookup({titles:["Example"],editorialEvidenceVersion:1});
assert.deepEqual(p.items[0].authors,["Writer"]);
assert.deepEqual(p.items[0].aliases,["Original Example"]);
assert.equal(p.items[0].detailOutcome,"VERIFIED_WITH_ALIASES");
assert.equal(detailCalls,1);
mode="dex";
p=await dex.lookup({titles:["Example"],editorialEvidenceVersion:1});
assert.deepEqual(p.items[0].authors,["Illustrator"]);
const input={binding:{externalWorkId:"mangadex:"+id,facetId:"en"}};
responseRows=[chapter(cid,"https://external.example/1","1"),chapter("aaaaaaaa-bbbb-4ccc-8ddd-222222222222","",null)];
p=await dex.chapters(input);
assert.equal(p.items.length,1);
assert.equal(p.items[0].rawNumber,null);
responseRows=[chapter(cid,null,"1"),chapter(cid.toUpperCase(),null,"1")];
await assert.rejects(dex.chapters(input),/duplicate chapter identity/);
console.log("MANGAALL_RECOVERED_SOURCE_CONTRACT=PASS|OFFLINE|NO_EDITORIAL_GRANT");
