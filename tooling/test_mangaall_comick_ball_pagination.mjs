import assert from "node:assert/strict";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root=process.argv[2];
const load=p=>import(pathToFileURL(path.join(root,p)).href);
const {createComickCatalogAdapter}=await load("modules/sources/comick/catalog.js");
const {createMangaBallAdapter}=await load("modules/sources/mangaball/catalog.js");
let short=false,total=35;
const comick=createComickCatalogAdapter(async(method,route,params)=>{
  const {page,lang}=Object.fromEntries(params);
  const offset=(Number(page)-1)*30;
  const count=Math.min(30,Math.max(0,total-offset))-(short?1:0);
  return {total,chapters:Array.from({length:count},(_,i)=>({hid:"c"+(offset+i),chap:String(offset+i+1),lang,vol:"2",title:"Fixture"}))};
});
const binding={externalWorkId:"comick:work",facetId:"pt-br"};
const p1=await comick.chapters({binding});
assert.equal(p1.items.length,30);
assert.equal(p1.items[0].volume,2);
assert.equal(p1.items[0].rawLabel,"Vol. 2 Ch. 1");
const p2=await comick.chapters({binding,cursor:p1.nextCursor});
assert.equal(p2.items.length,5);
assert.equal(p2.nextCursor,null);
short=true;
await assert.rejects(comick.chapters({binding,cursor:p1.nextCursor}),/invalid API response/);
short=false;
total=1000;
const late=await comick.chapters({binding,cursor:"comick:work:pt-br:33"});
assert.equal(late.items.length,30);
assert(late.nextCursor);
await assert.rejects(comick.chapters({binding,cursor:"comick:work:pt:33"}),/invalid cursor/);
let changed=false;
const ball=createMangaBallAdapter(async(method,route)=>{
  if(route.includes("search-advanced")) return {data:[{id:"work",name:"Fixture"},{id:"broken",name:""}],pagination:{page:1,total_pages:1}};
  if(route.includes("title/detail")) return {data:{id:"work",name:"Fixture"}};
  return {ALL_CHAPTERS:Array.from({length:205},(_,i)=>({number_float:i+1,translations:[
    {id:"br"+i,language:"pt-br",name:changed&&i===0?"Changed":"Original"},
    {id:"pt"+i,language:"pt-pt"},
  ]}))};
});
const b={externalWorkId:"mangaball:work",facetId:"pt-br"};
const first=await ball.chapters({binding:b});
assert(first.nextCursor);
assert(first.items.every(x=>x.language==="pt-br"));
const pt=await ball.chapters({binding:{...b,facetId:"pt"}});
assert(pt.items.every(x=>x.language==="pt"&&x.providerChapterId.includes(":pt")));
await assert.rejects(ball.chapters({binding:{...b,facetId:"pt"},cursor:first.nextCursor}),/invalid cursor/);
changed=true;
await assert.rejects(ball.chapters({binding:b,cursor:first.nextCursor}),/inventory changed/);
await assert.rejects(ball.lookup({titles:["Fixture"],requestedLanguage:"pt-br"}),/invalid API response/);
console.log("COMICK_BALL_PAGINATION=PASS");
