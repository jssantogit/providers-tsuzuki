#!/usr/bin/env python3
"""Code16 pre-signature release gate. Requires separate approval and green CI evidence."""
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
PRIOR_SHA = "5a30a5001392276280f484ca07547fd99d6d4322f494d6e1792177dec6662e97"
APPROVAL = "PUBLISH_MANGAALL_CODE16"
REVIEW_FILE = "review/mangaall-code16/approved-artifact.json"
VERSION = {"name": "0.7.3", "code": 16}
HEX = re.compile(r"[0-9a-f]{64}\Z")
GIT_SHA = re.compile(r"[0-9a-f]{40}\Z")

EXPECTED_MANIFEST = {
    "manifestVersion": 1,
    "id": ID,
    "name": "MangaAll",
    "version": VERSION,
    "minHostApi": 2,
    "entrypoint": "main.js",
    "capabilities": [
        {"id": "reading.lookup", "version": 1},
        {"id": "reading.chapters", "version": 1},
        {"id": "reading.pages", "version": 1},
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
                "https://mangaball.net",
                "https://*.poke-black-and-white.net",
                "https://*.red-and-blue.net",
                "https://atsu.moe",
                "https://cdn.atsu.moe",
                "https://official-website-api.webcomicsapp.com",
                "https://*.mangaina.com",
            ],
            "localNetwork": False,
        },
        "browser": {"origins": []},
        "storage": {"enabled": False},
        "secrets": [],
        "mangaAllChapterSnapshot": {"enabled": True},
    },
    "contentLanguages": ["en", "pt-br", "pt", "es"],
    "settings": [],
    "publication": "release",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_code16_publication(root, event, authorization, approved_sha):
    root = Path(root).resolve()
    manifest = read(root / "providers/mangaall/manifest.json")
    if manifest.get("id") != ID:
        raise ValueError("Code16 requires exact identity")
    if manifest.get("publication") == "development":
        raise ValueError("Code16 development package is not a release candidate")
    if manifest != EXPECTED_MANIFEST:
        raise ValueError("Code16 requires the exact reviewed release manifest")
    if event != "workflow_dispatch" or authorization != APPROVAL:
        raise ValueError("Code16 requires manual workflow dispatch and explicit approval")
    if not isinstance(approved_sha, str) or not HEX.fullmatch(approved_sha):
        raise ValueError("Code16 requires exact artifact SHA256")

    lock = root / REVIEW_FILE
    if not lock.is_file():
        raise ValueError("Code16 independently reviewed artifact lock missing or mismatched")
    approval = read(lock)
    if not isinstance(approval, dict):
        raise ValueError("Code16 independently reviewed artifact lock must be an object")
    expected_lock = {
        "reviewStatus": "approved",
        "versionCode": 16,
        "versionName": "0.7.3",
        "artifactSha256": approved_sha,
        "priorSequence": 40,
        "priorCode15Sha256": PRIOR_SHA,
    }
    if any(approval.get(key) != value for key, value in expected_lock.items()):
        raise ValueError("Code16 independently reviewed artifact lock missing or mismatched")
    for key in ("providerCiHead", "hostCiHead"):
        if not isinstance(approval.get(key), str) or not GIT_SHA.fullmatch(approval[key]):
            raise ValueError("Code16 approval requires exact Green CI heads")
    for key in ("providerCiRun", "hostCiRun", "hostPackageIntegrationRun"):
        if type(approval.get(key)) is not int or approval[key] <= 0:
            raise ValueError("Code16 approval requires successful CI and package integration run IDs")
    if (
        approval.get("providerCiConclusion") != "success"
        or approval.get("hostCiConclusion") != "success"
        or approval.get("hostPackageIntegration") != "success"
    ):
        raise ValueError("Code16 approval requires Green Provider, Host and package integration evidence")

    config = read(root / "repository/config.json")
    prior = read(root / "dist/index.payload.json")
    if (
        config.get("repositoryId") != REPO
        or prior.get("repositoryId") != REPO
        or config.get("keyId") != KEY_ID
        or config.get("sequence") != 40
        or prior.get("sequence") != 40
    ):
        raise ValueError("Code16 requires original signed sequence40")
    pem = (root / "repository/public-key.pem").read_text().splitlines()
    if (
        pem[0] != "-----BEGIN PUBLIC KEY-----"
        or pem[-1] != "-----END PUBLIC KEY-----"
        or hashlib.sha256(base64.b64decode("".join(pem[1:-1]), validate=True)).hexdigest() != ROOT_SHA
    ):
        raise ValueError("Code16 requires pinned P-256 trust root")
    rows = [item for item in prior.get("providers", []) if item.get("providerId") == ID]
    if (
        len(rows) != 1
        or rows[0].get("versionCode") != 15
        or rows[0].get("versionName") != "0.7.2"
        or rows[0].get("sha256") != PRIOR_SHA
    ):
        raise ValueError("Code16 requires exact code15 descriptor")
    old = root / "dist/providers/app.tsuzuki.mangaall-15.tsz"
    if not old.is_file() or sha(old) != PRIOR_SHA:
        raise ValueError("Code16 requires immutable code15 archive")

    verified = subprocess.run(
        ["node", "tooling/verify_index.mjs"],
        cwd=root,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if verified.returncode:
        raise ValueError("Code16 requires verified signed sequence40")

    new = root / "dist/providers/app.tsuzuki.mangaall-16.tsz"
    if not new.is_file() or sha(new) != approved_sha or approved_sha == PRIOR_SHA:
        raise ValueError("Code16 archive differs from reviewed digest")
    with zipfile.ZipFile(new) as candidate:
        if json.loads(candidate.read("manifest.json")) != EXPECTED_MANIFEST:
            raise ValueError("Code16 package grants or identity differ from reviewed manifest")

    with tempfile.TemporaryDirectory(prefix="code16-rebuild-") as tmp:
        rebuilt = Path(tmp) / "rebuilt.tsz"
        build(root / "providers/mangaall", rebuilt)
        if sha(rebuilt) != approved_sha:
            raise ValueError("Code16 source differs from reviewed package")
    return "AUTHORIZED_CODE16_PREFLIGHT_ONLY_NOT_SIGNED"
