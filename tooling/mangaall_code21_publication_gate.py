#!/usr/bin/env python3
"""Code21 pre-signature release gate. Requires separate approval and Green CI evidence."""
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
PRIOR_SHA = "06ffeedb4d662afde72dafe2cb38d920618e9dce7353e975a312fe28f465e476"
APPROVAL = "PUBLISH_MANGAALL_CODE21"
REVIEW_FILE = "review/mangaall-code21/approved-artifact.json"
VERSION = {"name": "0.7.8", "code": 21}
HEX = re.compile(r"[0-9a-f]{64}\Z")
GIT_SHA = re.compile(r"[0-9a-f]{40}\Z")

EXPECTED_MANIFEST = json.loads(r'''{"manifestVersion":1,"id":"app.tsuzuki.mangaall","name":"MangaAll","version":{"name":"0.7.8","code":21},"minHostApi":2,"entrypoint":"main.js","capabilities":[{"id":"reading.lookup","version":1},{"id":"reading.chapters","version":1},{"id":"reading.pages","version":1}],"permissions":{"network":{"origins":["https://api.mangadex.org","https://uploads.mangadex.org","https://*.mangadex.network","https://mangadot.net","https://mangafire.to","https://*.mangafire.to","https://mfcdn.cc","https://*.mfcdn.cc","https://mfcdn.nl","https://*.mfcdn.nl","https://mfcdn1.xyz","https://*.mfcdn1.xyz","https://mfcdn2.xyz","https://*.mfcdn2.xyz","https://mfcdn3.xyz","https://*.mfcdn3.xyz","https://mangaball.net","https://*.poke-black-and-white.net","https://*.red-and-blue.net","https://atsu.moe","https://cdn.atsu.moe","https://official-website-api.webcomicsapp.com","https://*.mangaina.com","https://www.webtoons.com","https://webtoon-phinf.pstatic.net","https://webtoon-image-phinf.pstatic.net","https://swebtoon-phinf.pstatic.net"],"localNetwork":false},"browser":{"origins":[]},"storage":{"enabled":false},"secrets":[],"mangaAllChapterSnapshot":{"enabled":true}},"contentLanguages":["en","pt-br","pt","es"],"settings":[],"publication":"release"}''')


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_code21_publication(root, event, authorization, approved_sha):
    root = Path(root).resolve()
    manifest = read(root / "providers/mangaall/manifest.json")
    if manifest.get("id") != ID:
        raise ValueError("Code21 requires exact identity")
    if manifest.get("publication") == "development":
        raise ValueError("Code21 development package is not a release candidate")
    if manifest != EXPECTED_MANIFEST:
        raise ValueError("Code21 requires the exact reviewed release manifest")
    if event != "push" or authorization != APPROVAL:
        raise ValueError("Code21 requires the dedicated release push and explicit approval")
    if not isinstance(approved_sha, str) or not HEX.fullmatch(approved_sha):
        raise ValueError("Code21 requires exact artifact SHA256")

    lock = root / REVIEW_FILE
    if not lock.is_file():
        raise ValueError("Code21 independently reviewed artifact lock missing or mismatched")
    approval = read(lock)
    if not isinstance(approval, dict):
        raise ValueError("Code21 independently reviewed artifact lock must be an object")
    expected_lock = {
        "reviewStatus": "approved",
        "versionCode": 21,
        "versionName": "0.7.8",
        "artifactSha256": approved_sha,
        "priorSequence": 44,
        "priorCode19Sha256": PRIOR_SHA,
    }
    if any(approval.get(key) != value for key, value in expected_lock.items()):
        raise ValueError("Code21 independently reviewed artifact lock missing or mismatched")
    for key in ("providerCiHead", "hostCiHead"):
        if not isinstance(approval.get(key), str) or not GIT_SHA.fullmatch(approval[key]):
            raise ValueError("Code21 approval requires exact Green CI heads")
    for key in ("providerCiRun", "hostCiRun", "hostPackageIntegrationRun"):
        if type(approval.get(key)) is not int or approval[key] <= 0:
            raise ValueError("Code21 approval requires successful CI and package integration run IDs")
    if (
        approval.get("providerCiConclusion") != "success"
        or approval.get("hostCiConclusion") != "success"
        or approval.get("hostPackageIntegration") != "success"
    ):
        raise ValueError("Code21 approval requires Green Provider, Host and package integration evidence")

    config = read(root / "repository/config.json")
    prior = read(root / "dist/index.payload.json")
    if (
        config.get("repositoryId") != REPO
        or prior.get("repositoryId") != REPO
        or config.get("keyId") != KEY_ID
        or config.get("sequence") != 44
        or prior.get("sequence") != 44
    ):
        raise ValueError("Code21 requires original signed sequence44")
    pem = (root / "repository/public-key.pem").read_text().splitlines()
    if (
        pem[0] != "-----BEGIN PUBLIC KEY-----"
        or pem[-1] != "-----END PUBLIC KEY-----"
        or hashlib.sha256(base64.b64decode("".join(pem[1:-1]), validate=True)).hexdigest() != ROOT_SHA
    ):
        raise ValueError("Code21 requires pinned P-256 trust root")
    rows = [item for item in prior.get("providers", []) if item.get("providerId") == ID]
    if (
        len(rows) != 1
        or rows[0].get("versionCode") != 19
        or rows[0].get("versionName") != "0.7.6"
        or rows[0].get("sha256") != PRIOR_SHA
    ):
        raise ValueError("Code21 requires exact code19 descriptor")
    old = root / "dist/providers/app.tsuzuki.mangaall-19.tsz"
    if not old.is_file() or sha(old) != PRIOR_SHA:
        raise ValueError("Code21 requires immutable code19 archive")

    verified = subprocess.run(
        ["node", "tooling/verify_index.mjs"],
        cwd=root,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if verified.returncode:
        raise ValueError("Code21 requires verified signed sequence44")

    new = root / "dist/providers/app.tsuzuki.mangaall-21.tsz"
    if not new.is_file() or sha(new) != approved_sha or approved_sha == PRIOR_SHA:
        raise ValueError("Code21 archive differs from reviewed digest")
    with zipfile.ZipFile(new) as candidate:
        if json.loads(candidate.read("manifest.json")) != EXPECTED_MANIFEST:
            raise ValueError("Code21 package grants or identity differ from reviewed manifest")

    with tempfile.TemporaryDirectory(prefix="code21-rebuild-") as tmp:
        rebuilt = Path(tmp) / "rebuilt.tsz"
        build(root / "providers/mangaall", rebuilt)
        if sha(rebuilt) != approved_sha:
            raise ValueError("Code21 source differs from reviewed package")
    return "AUTHORIZED_CODE21_PREFLIGHT_ONLY_NOT_SIGNED"
