import copy
import json
from pathlib import Path
import tempfile
import unittest

from mangaall_code18_publication_gate import (
    APPROVAL,
    EXPECTED_MANIFEST,
    check_code18_publication,
)
from mangaall_publication_gate import check_mangaall_publication


class Code18PublicationGateTest(unittest.TestCase):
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
        development["version"] = {"name": "0.7.5-dev", "code": 18}
        self.write_manifest(development)
        with self.assertRaisesRegex(ValueError, "development package"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_requires_manual_dispatch_exact_approval_and_sha(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code18_publication(self.root, "push", APPROVAL, "a" * 64)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code18_publication(self.root, "workflow_dispatch", "", "a" * 64)
        with self.assertRaisesRegex(ValueError, "SHA256"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "invalid")
        with self.assertRaisesRegex(ValueError, "artifact lock"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_manifest_is_exact_and_webtoon_origins_are_pinned(self):
        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].remove("https://www.webtoons.com")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].append("https://kagane.moe")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_review_lock_requires_green_ci_heads(self):
        self.write_manifest(EXPECTED_MANIFEST)
        lock = {
            "reviewStatus": "approved",
            "versionCode": 18,
            "versionName": "0.7.5",
            "artifactSha256": "a" * 64,
            "priorSequence": 42,
            "priorCode17Sha256": "3cfdf2a908dfceb41fcf1735e80b60d612eefbb793b42ef4f42a8ed3ed11fb3a",
        }
        review = self.root / "review/mangaall-code18/approved-artifact.json"
        review.parent.mkdir(parents=True)
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Green CI heads"):
            check_code18_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_code17_approval_cannot_authorize_code18_and_vice_versa(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "Earlier generation approvals"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code17_approval="PUBLISH_MANGAALL_CODE17",
                code17_sha="a" * 64,
                code18_approval=APPROVAL,
                code18_sha="b" * 64,
            )

        code17 = copy.deepcopy(EXPECTED_MANIFEST)
        code17["version"] = {"name": "0.7.4", "code": 17}
        self.write_manifest(code17)
        with self.assertRaisesRegex(ValueError, "Code18 authorization cannot apply"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code18_approval=APPROVAL,
                code18_sha="a" * 64,
            )


if __name__ == "__main__":
    unittest.main()
