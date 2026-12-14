/*
 * MangaAll is ONE provider installed through a verified signed index; MangaDex, MangaDot and MangaFire are internal
 * content sources. Do not publish independent source packages as MangaAll.
 *
 * The existing, tested MangaFire implementation is reused without changing
 * its standalone ID or requiring its standalone package to be installed.
 */
import { assertReadingReadyAdapters } from "./modules/router.js";
import { withRouterTelemetry } from "./modules/router-telemetry.js";
import { createMangaAllLookupV2Candidate } from "./modules/v2-candidate.js";
import mangaDex from "./modules/sources/mangadex/main.js";
import mangaDot from "./modules/sources/mangadot/future-main.js";
import mangaFire from "./modules/sources/mangafire/main.js";
import mangaBall from "./modules/sources/mangaball/main.js";
import { createWebcomicsAdapter } from "./modules/sources/webcomics/reading.js";
import { createWebtoonAdapter } from "./modules/sources/webtoon/reading.js";
import { createAtsumaruAdapter } from "./modules/sources/atsumaru/reading.js";

// Kagane and OniSaga are parked after repeated upstream HTTP 403 responses.
// Their source code remains for a future, separately reviewed investigation,
// but the active package no longer issues requests to either site.
const sourceIds = ["mangadex", "mangadot", "mangafire", "mangaball", "atsumaru", "webcomics", "webtoon"];

const adapters = assertReadingReadyAdapters({
  mangadex: mangaDex.reading,
  mangadot: mangaDot.reading,
  mangafire: mangaFire.reading,
  mangaball: mangaBall.reading,
  atsumaru: createAtsumaruAdapter(),
  webcomics: createWebcomicsAdapter(),
  webtoon: createWebtoonAdapter(),
}, sourceIds);

// Catalog-only sources have no approved Reader delivery contract. Report them
// explicitly without treating them as active adapters or inventing requests.
const catalogOnlySources = Object.freeze(["comick", "comikey"]);

export default {
  reading: withRouterTelemetry(observe => {
    const reading = createMangaAllLookupV2Candidate(adapters, sourceIds, observe);
    return Object.freeze({
      ...reading,
      async lookup(input) {
        if (input?.cursor == null) {
          for (const source of catalogOnlySources) {
            const language = ["en", "pt-br", "pt", "es"].includes(input?.requestedLanguage)
              ? input.requestedLanguage : null;
            await observe({stage:"lookup", source, language, outcome:"not_reading_ready"});
          }
        }
        return reading.lookup(input);
      },
    });
  }),
};
