import { makeClient } from "../mangadot/modules/http.js";
import { createMangaBallAdapter } from "./catalog.js";

// Normal direct HTTP client, with no challenge workaround or borrowed session.
// Explicitly limit the callable methods and routes to this adapter's contract.
// A rejected HTTP request remains a failure; private use does not confer access.
const routes = Object.freeze([
  ["GET", "/api/v1/title/search-advanced"],
  ["GET", /^\/api\/v1\/title\/detail\/[A-Za-z0-9_-]{1,128}$/],
  ["POST", "/api/v1/chapter/chapter-listing-by-title-id"],
  ["GET", "/api/v1/chapter-detail"],
]);

export function createMangaBallDirectAdapter(request = makeClient("https://mangaball.com", routes.map(([, route]) => route))) {
  const api = (method, pathname, query = [], body = null) => {
    if (!routes.some(([verb, route]) => verb === method &&
        (typeof route === "string" ? route === pathname : route.test(pathname)))) {
      throw Error("MangaAll unsupported endpoint");
    }
    return request(method, pathname, query, body);
  };
  return createMangaBallAdapter(api, { allowPages: true });
}

export default { reading: createMangaBallDirectAdapter() };
