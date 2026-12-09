#!/usr/bin/env python3
"""Code11 pre-signature gate. No signing, publishing, or editorial grants."""
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

from build_provider import build

ID = "app.tsuzuki.mangaall"
REPO = "app.tsuzuki.providers"
KEY_ID = "tsuzuki-provider-root-2026-02"
ROOT_SHA = "20875348d95649ff0009e329f0d43de1b84ccf8af7966c215d5e0f449e697159"
PRIOR_SHA = "bcdfd03ac18c3cfdd0517e08b58dde7efa1f5baa874e93002af28e518860f95f"
APPROVAL = "PUBLISH_MANGAALL_CODE11"
REVIEW_FILE = "review/mangaall-code11/approved-artifact.json"
VERSION = {"name": "0.6.0", "code": 11}
HEX = re.compile(r"[0-9a-f]{64}\Z")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_code11_publication(root, event, authorization, approved_sha):
    root = Path(root).resolve()
    manifest = read(root / "providers/mangaall/manifest.json")
    if manifest.get("id") != ID or manifest.get("version") != VERSION:
        raise ValueError("Code11 requires exact identity and 0.6.0 version")
    if manifest.get("publication") == "development":
        if authorization or approved_sha:
            raise ValueError("Code11 development source cannot be authorized")
        return "DEVELOPMENT_ONLY_NOT_SIGNED"
    if manifest.get("publication") != "release":
        raise ValueError("Code11 requires reviewed release manifest")
    if event != "workflow_dispatch" or authorization != APPROVAL:
        raise ValueError("Code11 requires manual workflow dispatch and explicit approval")
    if not isinstance(approved_sha, str) or not HEX.fullmatch(approved_sha):
        raise ValueError("Code11 requires exact artifact SHA256")
    lock = root / REVIEW_FILE
    if not lock.is_file() or read(lock) != {
        "reviewStatus": "approved", "versionCode": 11, "versionName": "0.6.0",
        "artifactSha256": approved_sha, "priorSequence": 36, "priorCode10Sha256": PRIOR_SHA,
    }:
        raise ValueError("Code11 independently reviewed artifact lock missing or mismatched")
    config = read(root / "repository/config.json")
    prior = read(root / "dist/index.payload.json")
    if (config.get("repositoryId") != REPO or prior.get("repositoryId") != REPO or
            config.get("keyId") != KEY_ID or config.get("sequence") != 36 or
            prior.get("sequence") != 36):
        raise ValueError("Code11 requires original sequence36")
    pem = (root / "repository/public-key.pem").read_text().splitlines()
    if (pem[0] != "-----BEGIN PUBLIC KEY-----" or pem[-1] != "-----END PUBLIC KEY-----" or
            hashlib.sha256(base64.b64decode("".join(pem[1:-1]), validate=True)).hexdigest() != ROOT_SHA):
        raise ValueError("Code11 requires pinned P-256 trust root")
    rows = [p for p in prior.get("providers", []) if p.get("providerId") == ID]
    if (len(rows) != 1 or rows[0].get("versionCode") != 10 or
            rows[0].get("versionName") != "0.5.5" or rows[0].get("sha256") != PRIOR_SHA):
        raise ValueError("Code11 requires exact code10 descriptor")
    old = root / "dist/providers/app.tsuzuki.mangaall-10.tsz"
    if not old.is_file() or sha(old) != PRIOR_SHA:
        raise ValueError("Code11 requires immutable code10 archive")
    verified = subprocess.run(["node", "tooling/verify_index.mjs"], cwd=root,
                              capture_output=True, timeout=30, check=False)
    if verified.returncode:
        raise ValueError("Code11 requires verified signed sequence36")
    new = root / "dist/providers/app.tsuzuki.mangaall-11.tsz"
    if not new.is_file() or sha(new) != approved_sha or approved_sha == PRIOR_SHA:
        raise ValueError("Code11 archive differs from reviewed digest")
    # Explicitly review only these permission/language deltas relative to code10.
    with zipfile.ZipFile(old) as previous, zipfile.ZipFile(new) as candidate:
        expected = json.loads(previous.read("manifest.json"))
        expected["version"] = VERSION
        expected["minHostApi"] = 2
        expected["permissions"]["browser"]["origins"] = []
        expected["permissions"]["mangaAllChapterSnapshot"] = {"enabled": True}
        expected["contentLanguages"] = ["en", "pt-br", "pt", "es"]
        source = {k: v for k, v in manifest.items() if k != "publication"}
        if source != expected or json.loads(candidate.read("manifest.json")) != expected:
            raise ValueError("Code11 grants or identity differ from reviewed delta")
    with tempfile.TemporaryDirectory(prefix="code11-rebuild-") as tmp:
        rebuilt = Path(tmp) / "rebuilt.tsz"
        build(root / "providers/mangaall", rebuilt)
        if sha(rebuilt) != approved_sha:
            raise ValueError("Code11 source differs from reviewed package")
    return "AUTHORIZED_CODE11_PREFLIGHT_ONLY_NOT_SIGNED"
