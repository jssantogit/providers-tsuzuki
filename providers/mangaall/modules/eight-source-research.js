import { withRouterTelemetry } from "./router-telemetry.js";
import { createMangaAllLookupV2Candidate } from "./v2-candidate.js";
import { EXPERIMENTAL_SOURCE_IDS } from "./router.js";
import { createComickCatalogAdapter } from "./sources/comick/catalog.js";
import { createMangaBallAdapter } from "./sources/mangaball/catalog.js";
import { createExperimentalCatalogAdapter } from "./sources/experimental-contract.js";

// Explicit research-only factory; the signed default entrypoint is unchanged.
export function createEightSourceResearch(existing, transports, sink) {
  const adapters = { ...existing,
    comick: createComickCatalogAdapter(transports.comick),
    mangaball: createMangaBallAdapter(transports.mangaball),
    atsumaru: createExperimentalCatalogAdapter("atsumaru", transports.atsumaru),
    kagane: createExperimentalCatalogAdapter("kagane", transports.kagane),
    onisaga: createExperimentalCatalogAdapter("onisaga", transports.onisaga),
  };
  return withRouterTelemetry(observe => createMangaAllLookupV2Candidate(adapters, EXPERIMENTAL_SOURCE_IDS, observe), sink);
}
