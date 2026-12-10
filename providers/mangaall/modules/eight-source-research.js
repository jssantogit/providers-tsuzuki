import { withRouterTelemetry } from "./router-telemetry.js";
import { createMangaAllLookupV2Candidate } from "./v2-candidate.js";
import { EXPERIMENTAL_SOURCE_IDS } from "./router.js";
import { createComickCatalogAdapter } from "./sources/comick/catalog.js";
import { createMangaBallAdapter } from "./sources/mangaball/catalog.js";
import { createAtsumaruAdapter } from "./sources/atsumaru/reading.js";
import { createExperimentalCatalogAdapter } from "./sources/experimental-contract.js";

// Research registry is independent of authorized runtime capabilities.
// An absent transport is NOT an empty inventory, and does not prevent the
// other four candidates from being evaluated in isolation.
export function createEightSourceResearch(existing, transports = {}, sink) {
  const adapters = { ...existing };
  const factories = {
    comick: transport => createComickCatalogAdapter(transport),
    mangaball: transport => createMangaBallAdapter(transport),
    atsumaru: transport => typeof transport === "function" ? createAtsumaruAdapter(transport) : createExperimentalCatalogAdapter("atsumaru", transport),
    kagane: transport => createExperimentalCatalogAdapter("kagane", transport),
    onisaga: transport => createExperimentalCatalogAdapter("onisaga", transport),
  };
  const status = {};
  for (const [source, factory] of Object.entries(factories)) {
    if (Object.hasOwn(existing, source)) throw Error("MangaAll duplicate research source");
    const transport = transports[source];
    if (transport == null) {
      status[source] = "TRANSPORT_UNAVAILABLE";
      continue;
    }
    adapters[source] = factory(transport);
    status[source] = source === "atsumaru" && typeof transport === "function" ? "DIRECT_READER_CANDIDATE" : "CATALOG_CONTRACT_ONLY";
  }
  const active = EXPERIMENTAL_SOURCE_IDS.filter(source => Object.hasOwn(adapters, source));
  const reading = withRouterTelemetry(observe => createMangaAllLookupV2Candidate(adapters, active, observe), sink);
  return Object.freeze({
    ...reading,
    researchSourceStatus: Object.freeze(status),
    activeSourceIds: Object.freeze(active),
  });
}
