#!/usr/bin/env python3
"""Code13 pre-signature gate. No signing, publishing, or editorial grants."""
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
PRIOR_SHA = "9e6c6db5f111ea47bd16f7c0e9413e90f568fd13d2864ee9e2b302ec2b1ab1c8"
APPROVAL = "PUBLISH_MANGAALL_CODE13"
REVIEW_FILE = "review/mangaall-code13/approved-artifact.json"
VERSION = {"name": "0.7.0", "code": 13}
HEX = re.compile(r"[0-9a-f]{64}\Z")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_code13_publication(root, event, authorization, approved_sha):
    root = Path(root).resolve()
    manifest = read(root / "providers/mangaall/manifest.json")
    if manifest.get("id") != ID:
        raise ValueError("Code13 requires exact identity")
    if manifest.get("publication") == "development":
        if manifest.get("version") != {"name": "0.7.0-dev", "code": 13} or authorization or approved_sha:
            raise ValueError("Code13 development source cannot be authorized")
        return "DEVELOPMENT_ONLY_NOT_SIGNED"
    if manifest.get("publication") != "release" or manifest.get("version") != VERSION:
        raise ValueError("Code13 requires reviewed release manifest")
    if event != "workflow_dispatch" or authorization != APPROVAL:
        raise ValueError("Code13 requires manual workflow dispatch and explicit approval")
    if not isinstance(approved_sha, str) or not HEX.fullmatch(approved_sha):
        raise ValueError("Code13 requires exact artifact SHA256")
    lock = root / REVIEW_FILE
    if not lock.is_file() or read(lock) != {
        "reviewStatus": "approved", "versionCode": 13, "versionName": "0.7.0",
        "artifactSha256": approved_sha, "priorSequence": 37, "priorCode11Sha256": PRIOR_SHA,
    }:
        raise ValueError("Code13 independently reviewed artifact lock missing or mismatched")
    config = read(root / "repository/config.json")
    prior = read(root / "dist/index.payload.json")
    if (config.get("repositoryId") != REPO or prior.get("repositoryId") != REPO or
            config.get("keyId") != KEY_ID or config.get("sequence") != 37 or
            prior.get("sequence") != 37):
        raise ValueError("Code13 requires original sequence37")
    pem = (root / "repository/public-key.pem").read_text().splitlines()
    if (pem[0] != "-----BEGIN PUBLIC KEY-----" or pem[-1] != "-----END PUBLIC KEY-----" or
            hashlib.sha256(base64.b64decode("".join(pem[1:-1]), validate=True)).hexdigest() != ROOT_SHA):
        raise ValueError("Code13 requires pinned P-256 trust root")
    rows = [p for p in prior.get("providers", []) if p.get("providerId") == ID]
    if (len(rows) != 1 or rows[0].get("versionCode") != 11 or
            rows[0].get("versionName") != "0.6.0" or rows[0].get("sha256") != PRIOR_SHA):
        raise ValueError("Code13 requires exact code11 descriptor")
    old = root / "dist/providers/app.tsuzuki.mangaall-11.tsz"
    if not old.is_file() or sha(old) != PRIOR_SHA:
        raise ValueError("Code13 requires immutable code11 archive")
    verified = subprocess.run(["node", "tooling/verify_index.mjs"], cwd=root,
                              capture_output=True, timeout=30, check=False)
    if verified.returncode:
        raise ValueError("Code13 requires verified signed sequence37")
    new = root / "dist/providers/app.tsuzuki.mangaall-13.tsz"
    if not new.is_file() or sha(new) != approved_sha or approved_sha == PRIOR_SHA:
        raise ValueError("Code13 archive differs from reviewed digest")
    # Pin all approved identity and permission fields, independently of mutable source.
    expected = json.loads('''{
    "manifestVersion": 1,
    "id": "app.tsuzuki.mangaall",
    "name": "MangaAll",
    "version": {
        "name": "0.7.0",
        "code": 13
    },
    "minHostApi": 2,
    "entrypoint": "main.js",
    "capabilities": [
        {
            "id": "reading.lookup",
            "version": 1
        },
        {
            "id": "reading.chapters",
            "version": 1
        },
        {
            "id": "reading.pages",
            "version": 1
        }
    ],
    "permissions": {
        "network": {
            "origins": [
                "https://api.mangadex.org",
                "https://uploads.mangadex.org",
                "https://*.mangadex.network",
                "https://mangadot.net",
                "https://mangafire.to",
                "https://*.mangafire.to",
                "https://mfcdn.cc",
                "https://*.mfcdn.cc",
                "https://mfcdn.nl",
                "https://*.mfcdn.nl",
                "https://mfcdn1.xyz",
                "https://*.mfcdn1.xyz",
                "https://mfcdn2.xyz",
                "https://*.mfcdn2.xyz",
                "https://mfcdn3.xyz",
                "https://*.mfcdn3.xyz",
                "https://mangaball.com",
                "https://*.poke-black-and-white.net",
                "https://*.red-and-blue.net",
                "https://atsu.moe",
                "https://cdn.atsu.moe",
                "https://onisaga.com",
                "https://media.onisaga.com",
                "https://official-website-api.webcomicsapp.com",
                "https://*.mangaina.com"
            ],
            "localNetwork": false
        },
        "browser": {
            "origins": []
        },
        "storage": {
            "enabled": false
        },
        "secrets": [],
        "mangaAllChapterSnapshot": {
            "enabled": true
        }
    },
    "contentLanguages": [
        "en",
        "pt-br",
        "pt",
        "es"
    ],
    "settings": []
}''')
    source = {k: v for k, v in manifest.items() if k != "publication"}
    with zipfile.ZipFile(new) as candidate:
        if source != expected or json.loads(candidate.read("manifest.json")) != expected:
            raise ValueError("Code13 grants or identity differ from reviewed manifest")
    with tempfile.TemporaryDirectory(prefix="code13-rebuild-") as tmp:
        rebuilt = Path(tmp) / "rebuilt.tsz"
        build(root / "providers/mangaall", rebuilt)
        if sha(rebuilt) != approved_sha:
            raise ValueError("Code13 source differs from reviewed package")
    return "AUTHORIZED_CODE13_PREFLIGHT_ONLY_NOT_SIGNED"
