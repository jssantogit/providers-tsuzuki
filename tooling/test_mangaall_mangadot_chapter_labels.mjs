import assert from "node:assert/strict";
import {chapters} from "../providers/mangaall/modules/sources/mangadot/modules/mangadot.js";
const fixtures=[
  [2,"(1r0n)","Ch. 2"],
  [1,"1. Let's. Get. Married.","Ch. 1 - Let's. Get. Married."],
  [0,"0. Prologue","Ch. 0 - Prologue"],
  [5,"6. Another title","Ch. 5 6. Another title"],
  [7,"7. Part 2","Ch. 7 7. Part 2"],
  [8,"(2r0n)","Ch. 8 (2r0n)"],
  [0,"0. Another title","Ch. 0 0. Another title"],
  [3,"3. [DELETED]","Ch. 3 3. [DELETED]"],
  [4.5,"(1r0n)","Ch. 4.5 (1r0n)"],
  [45,"50:50 Battle","Ch. 45 - “50:50 Battle”"],
  [234,"13 Is...","Ch. 234 - “13 Is...”"],
  [265,"10 Second Battle","Ch. 265 - “10 Second Battle”"],
  [314,'"Referee" Masahiko','Ch. 314 - "Referee" Masahiko'],
  [325,"卍(Ban)","Ch. 325 - 卍(Ban)"],
  [35,"??? ?? ????","Ch. 35 - ??? ?? ????"],
  [437,'"39" Or "8"','Ch. 437 - "39" Or "8"'],
  [126.01,"Special Episode","Ch. 126.01 Special Episode"],
  [242.01,"Recap Episode","Ch. 242.01 Recap Episode"],
  [5,"6 Part 2","Ch. 5 6 Part 2"],
  [5,"6: Another title","Ch. 5 6: Another title"],
  [5,'"Chapter 6"','Ch. 5 "Chapter 6"'],
  [5,"第6話","Ch. 5 第6話"],
];
globalThis.tsuzuki={http:{request:async()=>JSON.stringify({statusCode:200,body:JSON.stringify(fixtures.map(([number,title],i)=>({
  id:i+1,chapter_number:number,chapter_title:title,source:"user",language:"en",groups:[{name:"Fixture group"}]
})))})}};
try{
  const page=await chapters({binding:{externalWorkId:"mangadot:123",facetId:"en"}});
  assert.deepEqual(page.items.map(row=>row.rawLabel),fixtures.map(x=>x[2]));
  assert.deepEqual(page.items.map(row=>row.title),fixtures.map(x=>x[1]));
  assert.deepEqual(page.items.map(row=>row.rawNumber),fixtures.map(x=>x[0]));
  assert.ok(page.items.every(row=>row.scanlationGroup==="Fixture group"));
  console.log("MANGADOT_LABEL_REGRESSION="+page.items.length);
}finally{delete globalThis.tsuzuki;}
