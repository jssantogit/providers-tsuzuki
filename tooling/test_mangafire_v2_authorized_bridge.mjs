import assert from "node:assert/strict";
import { createAuthorizedV2Transport, createMangaFireV2Client } from "./mangafire_v2_client.mjs";

const json = JSON.stringify({data:[{id:"work1",title:"Fixture"}],meta:{last_page:1,has_more:false}});
const calls = [];
let response = {statusCode:200,body:"res:fixture",encrypted:true};
let decoded = json;
const request = createAuthorizedV2Transport({
  async send(method, url) { calls.push(["send", method, url]); return response; },
  async readClearJson(handle) { calls.push(["clear",handle]); return json; },
  async decodeAuthenticatedJson(handle) { calls.push(["decode",handle]); return decoded; },
  async release(handle) { calls.push(["release",handle]); },
});
const client = createMangaFireV2Client(request);
assert.equal((await client.searchTitles("Fixture","en")).items[0].hid,"work1");
assert.deepEqual(calls.map(c=>c[0]),["send","decode","release"]);
calls.length = 0;
response = {...response,encrypted:false};
assert.equal((await client.searchTitles("Fixture","en")).items[0].hid,"work1");
assert.deepEqual(calls.map(c=>c[0]),["send","clear","release"]);
for (const statusCode of [302,401,403,404,429]) {
  calls.length = 0;
  response = {statusCode,body:null,encrypted:false};
  await assert.rejects(client.searchTitles("Fixture","en"), error=>error.httpStatus===statusCode);
  assert.deepEqual(calls.map(c=>c[0]),["send"]);
}
calls.length = 0;
response = {statusCode:200,body:"res:fixture",encrypted:true};
decoded = "invalid authenticated JSON";
await assert.rejects(client.searchTitles("Fixture","en"),SyntaxError);
assert.deepEqual(calls.map(c=>c[0]),["send","decode","release"]);
calls.length = 0;
response = {statusCode:200,body:"res:fixture"};
await assert.rejects(client.searchTitles("Fixture","en"),SyntaxError);
assert.deepEqual(calls.map(c=>c[0]),["send","release"]);
console.log("MANGAFIRE_V2_AUTHORIZED_BRIDGE_FIXTURES=PASS|NETWORK=ZERO");
