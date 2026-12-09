"""Offline release rehearsal with authentic sequence36; never sign or publish."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from build_provider import build
from mangaall_code11_publication_gate import APPROVAL, PRIOR_SHA, REVIEW_FILE
from mangaall_publication_gate import check_mangaall_publication
from prepare_publication import prepare_publication

ROOT = Path(__file__).resolve().parents[1]


class Code11Gate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="code11-unsigned-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        # Keep the authentic sequence36 fixture after the actual publication.
        reference = Path(os.environ.get("MANGAALL_CODE11_SEQUENCE36_ROOT", ROOT))
        shutil.copytree(ROOT / "providers", self.root / "providers")
        for folder in ("repository", "dist"):
            shutil.copytree(reference / folder, self.root / folder)
        # Every rehearsal starts explicitly unpublished; the actual release
        # lock is verified separately against the ordinary production archive.
        manifest_path = self.root / "providers/mangaall/manifest.json"
        manifest = json.loads(manifest_path.read_text())
        manifest["publication"] = "development"
        manifest_path.write_text(json.dumps(manifest))
        (self.root / "tooling").mkdir()
        shutil.copyfile(ROOT / "tooling/verify_index.mjs", self.root / "tooling/verify_index.mjs")
        self.manifest = self.root / "providers/mangaall/manifest.json"
        self.artifact = self.root / "dist/providers/app.tsuzuki.mangaall-11.tsz"
        self.lock = self.root / REVIEW_FILE
        self.digest = ""

    def check(self, event="workflow_dispatch", auth=APPROVAL, digest=None, **extra):
        return check_mangaall_publication(
            self.root, event=event, code11_approval=auth,
            code11_sha=self.digest if digest is None else digest, **extra,
        )

    def prepare(self):
        m = json.loads(self.manifest.read_text())
        m["publication"] = "release"
        self.manifest.write_text(json.dumps(m))
        build(self.root / "providers/mangaall", self.artifact)
        self.digest = hashlib.sha256(self.artifact.read_bytes()).hexdigest()
        self.lock.parent.mkdir(parents=True, exist_ok=True)
        self.lock.write_text(json.dumps({
            "reviewStatus": "approved", "versionCode": 11, "versionName": "0.6.0",
            "artifactSha256": self.digest, "priorSequence": 36, "priorCode10Sha256": PRIOR_SHA,
        }))

    def test_development_never_authorizes(self):
        self.assertEqual(self.check(event="push", auth=""), "DEVELOPMENT_ONLY_NOT_SIGNED")
        with self.assertRaisesRegex(ValueError, "development"):
            self.check()
        self.assertFalse(self.lock.exists())

    def test_actual_prepared_release_lock_matches_ordinary_build_and_manual_gate(self):
        actual_manifest = json.loads((ROOT / "providers/mangaall/manifest.json").read_text())
        actual_lock = ROOT / REVIEW_FILE
        if actual_manifest["publication"] == "development":
            self.assertFalse(actual_lock.exists())
            return
        self.prepare()
        self.assertEqual(json.loads(actual_lock.read_text()), json.loads(self.lock.read_text()))
        shutil.copyfile(actual_lock, self.lock)
        self.assertEqual(self.check(), "AUTHORIZED_CODE11_PREFLIGHT_ONLY_NOT_SIGNED")
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            self.check(event="push", auth="")

    def test_exact_release_and_sequence37_rehearsal(self):
        # Development and release build must have the exact same bytes.
        build(self.root / "providers/mangaall", self.artifact)
        before = self.artifact.read_bytes()
        self.prepare()
        self.assertEqual(before, self.artifact.read_bytes())
        for event, auth, digest in [
            ("push", APPROVAL, self.digest), ("pull_request", APPROVAL, self.digest),
            ("workflow_dispatch", "", self.digest), ("workflow_dispatch", APPROVAL, "0" * 64),
        ]:
            with self.subTest(event=event, auth=auth, digest=digest), self.assertRaises(ValueError):
                self.check(event, auth, digest)
        with self.assertRaises(ValueError):
            self.check(code10_approval="PUBLISH_MANGAALL_CODE10")
        lock = self.lock.read_bytes()
        self.lock.unlink()
        with self.assertRaisesRegex(ValueError, "lock"):
            self.check()
        self.lock.write_bytes(lock)
        self.assertEqual(self.check(), "AUTHORIZED_CODE11_PREFLIGHT_ONLY_NOT_SIGNED")
        prior = json.loads((self.root / "dist/index.payload.json").read_text())
        old_envelope = (self.root / "dist/index.json").read_bytes()
        self.assertTrue(prepare_publication(self.root))
        subprocess.run(["node", str(ROOT / "tooling/build_index.mjs")], cwd=self.root, check=True)
        current = json.loads((self.root / "dist/index.payload.json").read_text())
        self.assertEqual(current["sequence"], 37)
        old = {p["providerId"]: p for p in prior["providers"]}
        new = {p["providerId"]: p for p in current["providers"]}
        self.assertEqual(old.keys(), new.keys())
        for identity in old:
            if identity != "app.tsuzuki.mangaall":
                self.assertEqual(old[identity], new[identity])
        self.assertEqual(new["app.tsuzuki.mangaall"]["sha256"], self.digest)
        self.assertEqual(new["app.tsuzuki.mangaall"]["minHostApi"], 2)
        self.assertEqual((self.root / "dist/index.json").read_bytes(), old_envelope)
        self.assertNotEqual(subprocess.run(["node", "tooling/verify_index.mjs"],
                                          cwd=self.root, capture_output=True).returncode, 0)
        print("CODE11_RELEASE_REHEARSAL=PASS|SEQUENCE=37|SIGNATURE=NONE|SHA256=" + self.digest)

    def test_changed_source_permission_and_prior_archive_denied(self):
        self.prepare()
        router = self.root / "providers/mangaall/modules/router.js"
        router.write_text(router.read_text() + "\n// drift\n")
        with self.assertRaisesRegex(ValueError, "source differs"):
            self.check()
        self.prepare()
        m = json.loads(self.manifest.read_text())
        m["permissions"]["network"]["origins"].append("https://unreviewed.example")
        self.manifest.write_text(json.dumps(m))
        self.prepare()
        with self.assertRaisesRegex(ValueError, "grants"):
            self.check()
        prior = self.root / "dist/providers/app.tsuzuki.mangaall-10.tsz"
        prior.write_bytes(prior.read_bytes() + b"drift")
        with self.assertRaisesRegex(ValueError, "immutable"):
            self.check()
