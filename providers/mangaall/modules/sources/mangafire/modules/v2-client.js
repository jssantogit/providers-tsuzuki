// Nonshipping candidate for the upstream-observed v2 wire shape. This adapter does not
// acquire signing keys, decrypt responses, solve challenges or retry refusals.
// Only an explicitly authorized host transport returning verified clear JSON can be used.
import { normalizeV2, v2Route } from "./v2-contract.js";

export const BASE_URL = "https://mangafire.to";
export function isTerminalMangaFireFailure(error) {
  return error?.challengeRequired === true || [401, 403, 404, 429].includes(error?.httpStatus);
}

// Bridge for a future host-owned, explicitly authorized transport. No keys or
// raw ciphertext cross this callback boundary; there is no fallback or retry.
export function createAuthorizedV2Transport({ send, readClearJson, decodeAuthenticatedJson, release }) {
  if (![send, readClearJson, decodeAuthenticatedJson, release].every(fn => typeof fn === "function")) {
    throw new TypeError("MangaFire v2 authorized transport is unavailable");
  }
  return async (method, url, headers) => {
    const response = await send(method, url, headers);
    const status = response?.statusCode;
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      throw new SyntaxError("MangaFire invalid HTTP status");
    }
    if (status !== 200) {
      if (response.body != null || response.encrypted === true) {
        throw new SyntaxError("MangaFire invalid denied response");
      }
      return JSON.stringify({ statusCode: status, body: "" });
    }
    const handle = response.body;
    if (typeof handle !== "string" || !/^res:[a-zA-Z0-9-]{1,128}$/.test(handle)) {
      throw new SyntaxError("MangaFire invalid binary response handle");
    }
    try {
      if (typeof response.encrypted !== "boolean") {
        throw new SyntaxError("MangaFire invalid response encoding");
      }
      const body = response.encrypted
        ? await decodeAuthenticatedJson(handle)
        : await readClearJson(handle);
      if (typeof body !== "string" || body.length > 1024 * 1024) {
        throw new SyntaxError("MangaFire invalid decoded response");
      }
      return JSON.stringify({ statusCode: status, body });
    } finally {
      await release(handle);
    }
  };
}

export function createMangaFireV2Client(request) {
  const execute = async (operation, options) => {
    const { path, query } = v2Route(operation, options);
    const pairs = Object.entries(query).map(([key, value]) =>
      encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
    const url = BASE_URL + path + (pairs.length ? "?" + pairs.join("&") : "");
    const raw = await request("GET", url, JSON.stringify({ Accept: "application/json" }));
    let response;
    try { response = JSON.parse(raw); }
    catch { throw new SyntaxError("MangaFire invalid HTTP response"); }
    const status = response?.statusCode;
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      throw new SyntaxError("MangaFire invalid HTTP status");
    }
    if (status !== 200) {
      if (status >= 200 && status < 300) throw new SyntaxError("MangaFire invalid HTTP status");
      const error = new Error("MangaFire API request failed with HTTP " + status);
      error.httpStatus = status;
      if (status === 403) error.challengeRequired = true;
      throw error;
    }
    if (typeof response.body !== "string" || response.body.length > 1024 * 1024) {
      throw new SyntaxError("MangaFire invalid response size");
    }
    if (/^\s*(?:<!doctype\s+html|<html(?:\s|>))/i.test(response.body)) {
      const error = new Error("MangaFire challenge required");
      error.challengeRequired = true;
      error.httpStatus = status;
      throw error;
    }
    let body;
    try { body = JSON.parse(response.body); }
    catch { throw new SyntaxError("MangaFire unauthorized or unsupported v2 response encoding"); }
    if (body?.error === "captcha_required") {
      const error = new Error("MangaFire challenge required");
      error.challengeRequired = true;
      error.httpStatus = status;
      throw error;
    }
    return normalizeV2(operation, { statusCode: status, body, encrypted: response.encrypted }, options);
  };
  return {
    searchTitles: (title, language, page = 1) => execute("search", { title, language, page }),
    titleDetails: id => execute("detail", { id }),
    chaptersForTitle: (id, language, page) => execute("inventory", { id, language, page }),
    pagesForChapter: id => execute("pages", { id }),
  };
}
