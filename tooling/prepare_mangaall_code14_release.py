#!/usr/bin/env python3
"""Build the release candidate from the already tested development payload, without signing."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import zipfile

from build_provider import build
from mangaall_code14_publication_gate import VERSION

TESTED_DEV_SHA = "eec46ffd8801410e289ce995fa0adffc3af3a876d97ddaa6611b993749f16de3"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare(root, development, output):
    root = Path(root).resolve()
    development = Path(development).resolve()
    output = Path(output).resolve()
    if output == development or output.is_relative_to(root):
        raise ValueError("Write the review artifact outside the repository and development archive")
    if digest(development) != TESTED_DEV_SHA:
        raise ValueError("Development archive differs from the validated code14 package")
    source = root / "providers/mangaall"
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("publication") != "development" or manifest.get("version") != {"name": "0.7.1-dev", "code": 14}:
        raise ValueError("Expected development manifest")
    with tempfile.TemporaryDirectory(prefix="code14-release-review-") as temp:
        copy = Path(temp) / "mangaall"
        shutil.copytree(source, copy)
        rebuilt = Path(temp) / "development.tsz"
        build(copy, rebuilt)
        if digest(rebuilt) != TESTED_DEV_SHA:
            raise ValueError("Source differs from previously tested package")
        manifest["version"] = VERSION
        manifest["publication"] = "release"
        (copy / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        candidate = Path(temp) / "candidate.tsz"
        build(copy, candidate)
        with zipfile.ZipFile(development) as old, zipfile.ZipFile(candidate) as new:
            if old.namelist() != new.namelist():
                raise ValueError("Package entries changed")
            for name in old.namelist():
                if name == "manifest.json":
                    expected = json.loads(old.read(name))
                    expected["version"] = VERSION
                    if json.loads(new.read(name)) != expected:
                        raise ValueError("Runtime manifest changed beyond release version")
                elif old.read(name) != new.read(name):
                    raise ValueError("Runtime payload changed: " + name)
        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(candidate, output)
    print("CODE14_UNSIGNED_RELEASE_REVIEW_ONLY|SHA256=" + digest(output))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("development", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    prepare(Path(__file__).resolve().parents[1], args.development, args.output)
