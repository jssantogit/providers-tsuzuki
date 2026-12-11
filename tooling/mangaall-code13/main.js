import {createMangaAllLookupV2Candidate} from "./modules/v2-candidate.js";
import dex from "./modules/sources/mangadex/main.js";
import dot from "./modules/sources/mangadot/future-main.js";
import fire from "./modules/sources/mangafire/main.js";
import ball from "./modules/sources/mangaball/main.js";
const adapters={mangadex:dex.reading,mangadot:dot.reading,mangafire:fire.reading,mangaball:ball.reading};
export default {reading:createMangaAllLookupV2Candidate(adapters,Object.keys(adapters))};
