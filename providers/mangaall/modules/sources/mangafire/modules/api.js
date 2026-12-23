/*
 * Code19 development candidate: the Host owns signing and decoding.
 * Only verified clear responses reach the existing adapter.
 */
import { createMangaFireV2Client } from "./v2-client.js";
export { BASE_URL, isTerminalMangaFireFailure } from "./v2-client.js";
const client = createMangaFireV2Client((method, url, headers) =>
  globalThis.tsuzuki.http.request(method, url, headers));
export const { searchTitles, titleDetails, chaptersForTitle, pagesForChapter } = client;
