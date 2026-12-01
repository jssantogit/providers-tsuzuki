#!/usr/bin/env python3
"""Separate unsigned research overlay. Never modify the signed production source."""
import hashlib
import io
from pathlib import Path
import sys
import zipfile

from mangaall_future_code11_candidate import unsigned_candidate_zip, git_blob_sha

SOURCE = "modules/sources/mangadex/modules/mangadex.js"
ORIGINAL_SHA = "7c3677b59b9bf50df17148d0221ec8b05f43fea7"
BEFORE = b"      releaseDateMillis: publishedDate(attrs),\n"
AFTER = b"""      releaseDateMillis: publishedDate(attrs),
      // Keep bibliographic evidence without promising direct delivery.
      ...(attrs.externalUrl != null && (typeof attrs.externalUrl !== "string" || attrs.externalUrl.trim())
        ? { externalDeliveryOnly: true } : {}),
"""


def unsigned_external_delivery_zip(repo_root: Path) -> bytes:
    original = unsigned_candidate_zip(repo_root)
    with zipfile.ZipFile(io.BytesIO(original)) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    assert git_blob_sha(files[SOURCE]) == ORIGINAL_SHA
    assert files[SOURCE].count(BEFORE) == 1
    files[SOURCE] = files[SOURCE].replace(BEFORE, AFTER)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, raw in sorted(files.items()):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, raw)
    return output.getvalue()


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    raw = unsigned_external_delivery_zip(root)
    assert raw == unsigned_external_delivery_zip(root)
    original = unsigned_candidate_zip(root)
    with zipfile.ZipFile(io.BytesIO(original)) as old, zipfile.ZipFile(io.BytesIO(raw)) as new:
        assert new.testzip() is None
        assert set(old.namelist()) == set(new.namelist())
        assert [n for n in old.namelist() if old.read(n) != new.read(n)] == [SOURCE]
        target = Path(sys.argv[1])
        assert not target.exists()
        target.mkdir()
        new.extractall(target)
        (target / "package.json").write_text('{"type":"module"}')
    print("EXTERNAL_DELIVERY_OVERLAY|unsigned=TRUE|shipping=NO|sha256=" + hashlib.sha256(raw).hexdigest())
