import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root=process.argv[2];
const {withRouterTelemetry}=await import(pathToFileURL(path.join(root,"modules/router-telemetry.js")).href);
const messages=[];
const wrapped=withRouterTelemetry(observe=>({
  async lookup(input) {
    observe({stage:"lookup",source:"kagane",language:input.requestedLanguage,outcome:"started"});
    await Promise.resolve();
    observe({stage:"lookup",source:"kagane",language:input.requestedLanguage,outcome:"received",received:1});
    return {items:[input.requestedLanguage],nextCursor:null};
  },
  async chapters(){throw Error("failed")},
}),async line=>{messages.push(line);if(messages.length===1)throw Error("log sink failure")});
const values=await Promise.all([wrapped.lookup({requestedLanguage:"en"}),wrapped.lookup({requestedLanguage:"pt-br"})]);
assert.deepEqual(values.map(v=>v.items),[["en"],["pt-br"]]);
assert.equal(messages.length,4);
assert(messages.every(x=>x.startsWith("mangaall_router_v1:")&&x.length<1024));
const decoded=messages.map(x=>JSON.parse(x.slice("mangaall_router_v1:".length)));
assert.equal(decoded.filter(x=>x.language==="en").length,2);
assert.equal(decoded.filter(x=>x.language==="pt-br").length,2);
await assert.rejects(wrapped.chapters({}),/failed/);
console.log("MANGAALL_ROUTER_TELEMETRY=PASS");
