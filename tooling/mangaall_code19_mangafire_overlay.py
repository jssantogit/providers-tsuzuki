#!/usr/bin/env python3
"""Build an unsigned, memory-only code19 development candidate from consolidated sources.

This stages the real MangaFire adapter against the existing Host HTTP bridge.
It never writes providers/, dist/, a .tsz, an APK, a signed index, or a release.
"""
import hashlib
import io
import json
from pathlib import Path
import zipfile

from build_provider import MAX_ENTRIES, MAX_ENTRY_BYTES, MAX_TOTAL_BYTES, package_files

MODULE = "modules/sources/mangafire/modules/"
API_WRAPPER = b"""/*
 * Code19 development candidate: the Host owns signing and decoding.
 * Only verified clear responses reach the existing adapter.
 */
import { createMangaFireV2Client } from "./v2-client.js";
export { BASE_URL, isTerminalMangaFireFailure } from "./v2-client.js";
const client = createMangaFireV2Client((method, url, headers) =>
  globalThis.tsuzuki.http.request(method, url, headers));
export const { searchTitles, titleDetails, chaptersForTitle, pagesForChapter } = client;
"""


def candidate_files(repo_root: Path) -> dict[str, bytes]:
    source = repo_root / "providers" / "mangaall"
    manifest, paths = package_files(source)
    if (
        manifest.get("id") != "app.tsuzuki.mangaall"
        or manifest.get("version") != {"name": "0.7.5", "code": 18}
        or manifest.get("publication") != "release"
        or manifest.get("minHostApi") != 2
        or manifest["permissions"]["network"].get("localNetwork") is not False
        or "https://mangafire.to" not in manifest["permissions"]["network"]["origins"]
    ):
        raise ValueError("Expected consolidated code18 source and existing MangaFire origin")
    files = {name: path.read_bytes() for name, path in paths}
    if b'from "./vrf.js"' not in files[MODULE + "api.js"]:
        raise ValueError("Legacy MangaFire API adapter changed; review overlay")
    if MODULE + "v2-client.js" in files or MODULE + "v2-contract.js" in files:
        raise ValueError("MangaFire v2 overlay path already exists")
    client = (repo_root / "tooling/mangafire_v2_client.mjs").read_bytes()
    if client.count(b'from "./mangafire_v2_contract.mjs"') != 1:
        raise ValueError("Unexpected v2 client import")
    files[MODULE + "api.js"] = API_WRAPPER
    files[MODULE + "v2-client.js"] = client.replace(
        b'from "./mangafire_v2_contract.mjs"', b'from "./v2-contract.js"'
    )
    files[MODULE + "v2-contract.js"] = (repo_root / "tooling/mangafire_v2_contract.mjs").read_bytes()
    # Leave the old source tree untouched; remove only the retired signer in
    # this development candidate after checking that no other module imports it.
    if any(b'from "./vrf.js"' in body for name, body in files.items() if name.startswith(MODULE)):
        raise ValueError("Unexpected remaining legacy signer reference")
    files.pop(MODULE + "vrf.js", None)
    manifest["version"] = {"name": "0.7.6-development", "code": 19}
    manifest["publication"] = "development"
    files["manifest.json"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    if len(files) > MAX_ENTRIES or any(len(body) > MAX_ENTRY_BYTES for body in files.values()):
        raise ValueError("Code19 candidate exceeds per-entry bounds")
    if sum(map(len, files.values())) > MAX_TOTAL_BYTES:
        raise ValueError("Code19 candidate exceeds total uncompressed bound")
    return files


def unsigned_candidate_zip(repo_root: Path) -> bytes:
    files = candidate_files(repo_root)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, body in sorted(files.items()):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, body)
    return output.getvalue()


if __name__ == "__main__":
    repo_root = Path(__file__).resolve().parent.parent
    blob = unsigned_candidate_zip(repo_root)
    print("MANGAALL_CODE19_DEVELOPMENT|memory_only=TRUE|unsigned=TRUE|sha256=" +
          hashlib.sha256(blob).hexdigest())
