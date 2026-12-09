import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const dir = process.argv[2];
const { apiJson } = await import(pathToFileURL(path.join(dir, "modules/sources/mangafire/modules/api.js")).href);
let raw, count = 0, browserCount = 0;
globalThis.tsuzuki = {
  http: { async request(method, url, headers) {
    count++;
    assert.equal(method, "GET");
    assert.equal(new URL(url).origin, "https://mangafire.to");
    assert.equal(JSON.parse(headers).Accept, "application/json");
    return raw;
  }},
  browser: { async readText() { browserCount++; throw Error("browser forbidden"); }},
};
async function fail(response, predicate) {
  raw = JSON.stringify(response);
  const before = count;
  await assert.rejects(apiJson("/fixture"), predicate);
  assert.equal(count, before + 1);
  assert.equal(browserCount, 0);
}
for (const statusCode of [301, 401, 403, 404, 429, 500]) {
  await fail({ statusCode, body: "" }, e => e.httpStatus === statusCode);
}
await fail({ statusCode: 200, body: "<html>error</html>" }, e => e.challengeRequired === true);
await fail({ statusCode: 200, body: '{"error":"captcha_required"}' }, e => e.challengeRequired === true);
await fail({ statusCode: 200, body: "invalid" }, SyntaxError);
await fail({ statusCode: 200, body: " ".repeat(1024 * 1024 + 1) }, SyntaxError);
await fail({ statusCode: "200", body: "{}" }, SyntaxError);
raw = JSON.stringify({ statusCode: 200, body: '{"items":[]}' });
assert.deepEqual(await apiJson("/fixture"), { items: [] });
assert.equal(browserCount, 0);
console.log("MANGAFIRE_DIRECT_HTTP=PASS|BROWSER_CALLS=ZERO|OFFLINE_ONLY");
