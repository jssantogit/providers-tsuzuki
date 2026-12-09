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
assert manifest["publication"] == "development"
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
for folder in ("dist", "repository"):
    for path in (reference / folder).rglob("*"):
        if path.is_file():
            assert (ROOT / path.relative_to(reference)).read_bytes() == path.read_bytes(), str(path)
print("CODE11_UNCHANGED_SOURCE_PARITY=PASS|RECOVERED_DELTAS=2|ADDED_MODULES=1")
print("UNSIGNED_CODE11_SHA256=" + hashlib.sha256(output.read_bytes()).hexdigest())
