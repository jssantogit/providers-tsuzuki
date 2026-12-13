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

function responseStatus(error) {
  const match = /^MangaAll HTTP ([1-5][0-9]{2})$/.exec(error?.message || "");
  return Number.isInteger(error?.httpStatus) ? error.httpStatus : match ? Number(match[1]) : null;
}

function terminalHttpError(status) {
  const error = Error("MangaAll HTTP " + status);
  error.httpStatus = status;
  return error;
}

export function createMangaBallDirectAdapter(request = makeClient("https://mangaball.net", routes.map(([, route]) => route))) {
  let terminalStatus = null;
  const guardedRequest = async (...args) => {
    if (terminalStatus !== null) throw terminalHttpError(terminalStatus);
    try {
      return await request(...args);
    } catch (error) {
      const status = responseStatus(error);
      if ([301,401,403,429].includes(status)) terminalStatus = status;
      throw error;
    }
  };
  const api = (method, pathname, query = [], body = null) => {
    if (!routes.some(([verb, route]) => verb === method &&
        (typeof route === "string" ? route === pathname : route.test(pathname)))) {
      throw Error("MangaAll unsupported endpoint");
    }
    return guardedRequest(method, pathname, query, body);
  };
  return createMangaBallAdapter(api, { allowPages: true });
}

export default { reading: createMangaBallDirectAdapter() };
