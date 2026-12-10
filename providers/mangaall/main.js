/*
 * MangaAll is ONE provider installed through a verified signed index; MangaDex, MangaDot and MangaFire are internal
 * content sources. Do not publish independent source packages as MangaAll.
 *
 * The existing, tested MangaFire implementation is reused without changing
 * its standalone ID or requiring its standalone package to be installed.
 */
import { withRouterTelemetry } from "./modules/router-telemetry.js";
import { createMangaAllLookupV2Candidate } from "./modules/v2-candidate.js";
import mangaDex from "./modules/sources/mangadex/main.js";
import mangaDot from "./modules/sources/mangadot/future-main.js";
import mangaFire from "./modules/sources/mangafire/main.js";

export default {
  reading: withRouterTelemetry(observe => createMangaAllLookupV2Candidate({
    mangadex: mangaDex.reading,
    mangadot: mangaDot.reading,
    mangafire: mangaFire.reading,
  }, undefined, observe)),
};
