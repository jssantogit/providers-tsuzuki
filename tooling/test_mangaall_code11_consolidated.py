#!/usr/bin/env python3
"""Verify ordinary code11 packaging is identical to the reviewed candidate."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import zipfile

from build_provider import build

ROOT = Path(__file__).resolve().parents[1]
reference, output = map(Path, sys.argv[1:])
assert reference.resolve() != ROOT
manifest = json.loads((ROOT / "providers/mangaall/manifest.json").read_text())
assert manifest["publication"] in ("development", "release")
assert manifest["version"]["code"] == 11
assert manifest["minHostApi"] == 2
assert manifest["permissions"]["browser"]["origins"] == []
assert manifest["permissions"]["mangaAllChapterSnapshot"] == {"enabled": True}
assert manifest["contentLanguages"] == ["en", "pt-br", "pt", "es"]
expected = output.with_name("reference-code11.tsz")
subprocess.run(
    [sys.executable, "-c",
     "from pathlib import Path; from mangaall_future_code11_candidate import unsigned_candidate_zip; "
     "import sys; Path(sys.argv[1]).write_bytes(unsigned_candidate_zip(Path.cwd().parent))",
     str(expected.resolve())],
    cwd=reference / "tooling", check=True,
)
build(ROOT / "providers/mangaall", output)
with zipfile.ZipFile(expected) as ref, zipfile.ZipFile(output) as actual:
    assert actual.testzip() is None
    # Explicitly enumerate recovered runtime changes. Every other entry,
    # including the native bridge and MangaFire, remains byte-identical.
    changed = {
        "modules/sources/mangadot/modules/mangadot.js",
        "modules/sources/mangadex/modules/mangadex.js",
    }
    added = {"modules/sources/mangadot/modules/creator-evidence.js"}
    assert set(actual.namelist()) == set(ref.namelist()) | added
    for name in changed:
        assert ref.read(name) != actual.read(name), "Missing recovered runtime change: " + name
    for name in added:
        assert actual.read(name) == (ROOT / "providers/mangaall" / name).read_bytes()
    for name in ref.namelist():
        if name == "manifest.json":
            previous = json.loads(ref.read(name))
            previous["version"]["name"] = "0.6.0"
            assert json.loads(actual.read(name)) == previous, "Unexpected manifest delta"
        elif name not in changed:
            assert ref.read(name) == actual.read(name), "Source promotion drift: " + name
digest = hashlib.sha256(output.read_bytes()).hexdigest()
from mangaall_code11_publication_gate import PRIOR_SHA, REVIEW_FILE
lock = ROOT / REVIEW_FILE
if manifest["publication"] == "release":
    assert json.loads(lock.read_text()) == {
        "reviewStatus": "approved", "versionCode": 11, "versionName": "0.6.0",
        "artifactSha256": digest, "priorSequence": 36, "priorCode10Sha256": PRIOR_SHA,
    }
else:
    assert not lock.exists()
# Before publication the signed repository remains byte-identical. After
# publication only the signed index/config may advance; old archives remain
# immutable, and verify_index.mjs separately authenticates the current index.
payload = json.loads((ROOT / "dist/index.payload.json").read_text())
sequence = payload["sequence"]
if sequence != 36:
    assert sequence >= 37 and manifest["publication"] == "release"
    rows = [row for row in payload["providers"] if row["providerId"] == manifest["id"]]
    assert len(rows) == 1
    assert rows[0]["versionCode"] == 11 and rows[0]["sha256"] == digest
    assert rows[0]["versionName"] == "0.6.0" and rows[0]["minHostApi"] == 2
    assert (ROOT / "dist/providers/app.tsuzuki.mangaall-11.tsz").read_bytes() == output.read_bytes()
for folder in ("dist", "repository"):
    for path in (reference / folder).rglob("*"):
        if path.is_file():
            relative = path.relative_to(reference)
            if sequence >= 37 and relative.as_posix() in (
                "dist/index.json", "dist/index.payload.json", "repository/config.json"
            ):
                continue
            assert (ROOT / relative).read_bytes() == path.read_bytes(), str(path)
print("CODE11_UNCHANGED_SOURCE_PARITY=PASS|RECOVERED_DELTAS=2|ADDED_MODULES=1")
print("UNSIGNED_CODE11_SHA256=" + digest)
