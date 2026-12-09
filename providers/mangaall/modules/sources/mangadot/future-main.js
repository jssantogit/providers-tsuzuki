/*
 * NONSHIPPING overlay. Uses the SAME three-source product/router; changes
 * only the MangaDot reading.chapters adapter. Lookup and Reader pages stay
 * on the original source module. This does not grant editorial authority.
 */
import original from "./main.js";
import { futureMangaDotChaptersViaNativeHost } from "./future-native-bridge.js";
export default {
  reading: {
    ...original.reading,
    chapters: (input) => futureMangaDotChaptersViaNativeHost(
      input, globalThis.tsuzuki?.mangaAllChapterSnapshot,
    ),
  },
};
