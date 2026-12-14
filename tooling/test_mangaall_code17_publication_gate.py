import copy
import json
from pathlib import Path
import tempfile
import unittest

from mangaall_code17_publication_gate import (
    APPROVAL,
    EXPECTED_MANIFEST,
    check_code17_publication,
)
from mangaall_publication_gate import check_mangaall_publication


class Code17PublicationGateTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.manifest = self.root / "providers/mangaall/manifest.json"
        self.manifest.parent.mkdir(parents=True)

    def write_manifest(self, manifest):
        self.manifest.write_text(json.dumps(manifest), encoding="utf-8")

    def test_development_candidate_is_not_a_release_candidate(self):
        development = copy.deepcopy(EXPECTED_MANIFEST)
        development["publication"] = "development"
        development["version"] = {"name": "0.7.4-dev", "code": 17}
        self.write_manifest(development)
        with self.assertRaisesRegex(ValueError, "development package"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_requires_manual_dispatch_exact_approval_and_sha(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code17_publication(self.root, "push", APPROVAL, "a" * 64)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code17_publication(self.root, "workflow_dispatch", "", "a" * 64)
        with self.assertRaisesRegex(ValueError, "SHA256"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "invalid")
        with self.assertRaisesRegex(ValueError, "artifact lock"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_manifest_is_exact_and_webtoon_origins_are_pinned(self):
        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].remove("https://www.webtoons.com")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].append("https://kagane.moe")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_review_lock_requires_green_ci_heads(self):
        self.write_manifest(EXPECTED_MANIFEST)
        lock = {
            "reviewStatus": "approved",
            "versionCode": 17,
            "versionName": "0.7.4",
            "artifactSha256": "a" * 64,
            "priorSequence": 41,
            "priorCode16Sha256": "fa455f7bf8c04eafb3a59e18111188cd6dcf8c754cff72c0571489e8bc14d8fb",
        }
        review = self.root / "review/mangaall-code17/approved-artifact.json"
        review.parent.mkdir(parents=True)
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Green CI heads"):
            check_code17_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_code16_approval_cannot_authorize_code17_and_vice_versa(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "Earlier generation approvals"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code16_approval="PUBLISH_MANGAALL_CODE16",
                code16_sha="a" * 64,
                code17_approval=APPROVAL,
                code17_sha="b" * 64,
            )

        code16 = copy.deepcopy(EXPECTED_MANIFEST)
        code16["version"] = {"name": "0.7.3", "code": 16}
        self.write_manifest(code16)
        with self.assertRaisesRegex(ValueError, "Code17 authorization cannot apply"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code17_approval=APPROVAL,
                code17_sha="a" * 64,
            )


if __name__ == "__main__":
    unittest.main()
