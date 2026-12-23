import copy
import json
from pathlib import Path
import tempfile
import unittest

from mangaall_code19_publication_gate import (
    APPROVAL,
    EXPECTED_MANIFEST,
    check_code19_publication,
)
from mangaall_publication_gate import check_mangaall_publication


class Code19PublicationGateTest(unittest.TestCase):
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
        development["version"] = {"name": "0.7.6-dev", "code": 19}
        self.write_manifest(development)
        with self.assertRaisesRegex(ValueError, "development package"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_requires_manual_dispatch_exact_approval_and_sha(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code19_publication(self.root, "push", APPROVAL, "a" * 64)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code19_publication(self.root, "workflow_dispatch", "", "a" * 64)
        with self.assertRaisesRegex(ValueError, "SHA256"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "invalid")
        with self.assertRaisesRegex(ValueError, "artifact lock"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_manifest_is_exact_and_webtoon_origins_are_pinned(self):
        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].remove("https://www.webtoons.com")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].append("https://kagane.moe")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_review_lock_requires_green_ci_heads(self):
        self.write_manifest(EXPECTED_MANIFEST)
        lock = {
            "reviewStatus": "approved",
            "versionCode": 19,
            "versionName": "0.7.6",
            "artifactSha256": "a" * 64,
            "priorSequence": 43,
            "priorCode18Sha256": "235b32887d0f255dadcb77033654fb3ba9c8515169c3be33b7a6de9b26a3f3aa",
        }
        review = self.root / "review/mangaall-code19/approved-artifact.json"
        review.parent.mkdir(parents=True)
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Green CI heads"):
            check_code19_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_code18_approval_cannot_authorize_code19_and_vice_versa(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "Earlier generation approvals"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code18_approval="PUBLISH_MANGAALL_CODE18",
                code18_sha="a" * 64,
                code19_approval=APPROVAL,
                code19_sha="b" * 64,
            )

        code18 = copy.deepcopy(EXPECTED_MANIFEST)
        code18["version"] = {"name": "0.7.5", "code": 18}
        self.write_manifest(code18)
        with self.assertRaisesRegex(ValueError, "Code19 authorization cannot apply"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code19_approval=APPROVAL,
                code19_sha="a" * 64,
            )


if __name__ == "__main__":
    unittest.main()
