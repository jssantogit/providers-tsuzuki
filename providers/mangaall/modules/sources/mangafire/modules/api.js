/*
 * Portions adapted from the MangaFire extension in keiyoushi/extensions-source
 * (Apache-2.0), substantially modified for the Tsuzuki Provider Platform.
 * See assets/THIRD_PARTY_NOTICES.txt.
 */

import { signedApiUrl } from "./vrf.js";

export const BASE_URL = "https://mangafire.to";

function pairsFromObject(values) {
  const pairs = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) pairs.push([`${key}[]`, item]);
    } else {
      pairs.push([key, value]);
    }
  }
  return pairs;
}

function parseJsonBody(body) {
  const value = JSON.parse(body);
  if (value && typeof value === "object" && value.error === "captcha_required") {
    const error = new Error("MangaFire challenge required");
    error.challengeRequired = true;
    throw error;
  }
  return value;
}

// Future candidate: direct HTTP only, no Browser Host fallback on denial.
export function isTerminalMangaFireFailure(error) {
  return error?.challengeRequired === true ||
    [401, 403, 404, 429].includes(error?.httpStatus);
}

export async function apiJson(path, params = {}) {
  const url = signedApiUrl(BASE_URL, path, pairsFromObject(params));
  const responseJson = await globalThis.tsuzuki.http.request(
    "GET",
    url,
    JSON.stringify({ Accept: "application/json" }),
  );
  let response;
  try { response = JSON.parse(responseJson); }
  catch { throw new SyntaxError("MangaFire invalid HTTP response"); }
  const status = response?.statusCode;
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    throw new SyntaxError("MangaFire invalid HTTP status");
  }
  if (status < 200 || status >= 300) {
    const error = new Error("MangaFire API request failed with HTTP " + status);
    error.httpStatus = status;
    if (status === 403) error.challengeRequired = true;
    throw error;
  }
  if (typeof response.body !== "string" || response.body.length > 1024 * 1024) {
    throw new SyntaxError("MangaFire invalid response size");
  }
  try { return parseJsonBody(response.body); }
  catch (error) {
    if (error?.challengeRequired === true ||
        /^\s*(?:<!doctype\s+html|<html(?:\s|>))/i.test(response.body)) {
      const blocked = new Error("MangaFire challenge required");
      blocked.challengeRequired = true;
      blocked.httpStatus = status;
      throw blocked;
    }
    throw new SyntaxError("MangaFire invalid JSON");
  }
}

export async function searchTitles(title, language) {
  return apiJson("/api/titles", {
    keyword: title,
    languages: [language],
    page: 1,
    limit: 20,
  });
}

export async function titleDetails(externalWorkId) {
  return apiJson(`/api/titles/${encodeURIComponent(externalWorkId)}`);
}

export async function chaptersForTitle(externalWorkId, language, page) {
  return apiJson(`/api/titles/${encodeURIComponent(externalWorkId)}/chapters`, {
    language,
    sort: "number",
    // The Host can hit its bounded collection deadline after one page. Fetch
    // earliest chapters first so a valid partial result does not start at 150+.
    order: "asc",
    page,
    limit: 200,
  });
}

export async function pagesForChapter(providerChapterId) {
  return apiJson(`/api/chapters/${encodeURIComponent(providerChapterId)}`);
}
