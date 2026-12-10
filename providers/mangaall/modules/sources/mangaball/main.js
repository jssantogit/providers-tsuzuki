// Development entrypoint for the next private candidate. Normal public API
// transport only; no proxy, cookie harvesting, challenge bypass or fallback.
import { makeClient } from "../mangadot/modules/http.js";
import { createMangaBallAdapter } from "./catalog.js";
const api=makeClient("https://mangaball.com",[
  "/api/v1/title/search-advanced",
  "/api/v1/chapter/chapter-listing-by-title-id",
  "/api/v1/chapter-detail",
  /^\/api\/v1\/title\/detail\/[A-Za-z0-9_-]{1,128}$/,
]);
export default {reading:createMangaBallAdapter(api,{allowPages:true})};
