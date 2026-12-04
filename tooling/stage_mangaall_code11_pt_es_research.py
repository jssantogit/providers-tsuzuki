#!/usr/bin/env python3
"""Extract and verify the nonshipping future code11 candidate in a temp directory."""
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tooling"))
from mangaall_future_code11_candidate import unsigned_candidate_zip  # noqa: E402


def stage(destination):
    destination = destination.resolve()
    if destination.exists() or ROOT.resolve() in destination.parents:
        raise ValueError("Use a fresh temporary directory outside the repository")

    candidate = unsigned_candidate_zip(ROOT)
    with zipfile.ZipFile(__import__("io").BytesIO(candidate)) as archive:
        if archive.testzip() is not None:
            raise ValueError("FUTURE_CODE11_ZIP_INTEGRITY")
        archive.extractall(destination)

    manifest = json.loads((destination / "manifest.json").read_text(encoding="utf-8"))
    if (
        manifest.get("id") != "app.tsuzuki.mangaall"
        or manifest.get("version", {}).get("code") != 11
        or manifest.get("publication") is not None
        or manifest.get("contentLanguages") != ["en", "pt-br", "pt", "es"]
        or manifest.get("permissions", {}).get("mangaAllChapterSnapshot") != {"enabled": True}
    ):
        raise ValueError("Expected unsigned four-language code11 candidate")

    router = (destination / "modules/router.js").read_text(encoding="utf-8")
    dex = (destination / "modules/sources/mangadex/modules/mangadex.js").read_text(encoding="utf-8")
    bridge = (destination / "modules/sources/mangadot/future-native-bridge.js").read_text(encoding="utf-8")
    if (
        'mangadex: new Set(["en", "pt-br", "pt", "es"])' not in router
        or 'const LANGUAGES = new Set(["en", "pt-br", "pt", "es"])' not in dex
        or "coverageObservedCount: observedCount" not in dex
        or '"Unnumbered source entry"' not in dex
        or "row.rawNumber!==null" not in bridge
    ):
        raise ValueError("Four-language or unnumbered evidence contract missing")

    print(
        "MANGAALL_CODE11_PT_ES_FIXTURE|code11=UNSIGNED|native_mangadot=STAGED|"
        "mangadex_facets=EN_PTBR_PT_ES|unnumbered=OBSERVED|code10=UNCHANGED|publication=NONE"
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: stage_mangaall_code11_pt_es_research.py TEMP_DIRECTORY")
    stage(Path(sys.argv[1]))
