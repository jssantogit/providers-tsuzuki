import copy
import json
from pathlib import Path
import tempfile
import unittest

from mangaall_code16_publication_gate import (
    APPROVAL,
    EXPECTED_MANIFEST,
    check_code16_publication,
)
from mangaall_publication_gate import check_mangaall_publication


class Code16PublicationGateTest(unittest.TestCase):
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
        development["version"] = {"name": "0.7.3-dev", "code": 16}
        self.write_manifest(development)
        with self.assertRaisesRegex(ValueError, "development package"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_requires_manual_dispatch_exact_approval_and_sha(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code16_publication(self.root, "push", APPROVAL, "a" * 64)
        with self.assertRaisesRegex(ValueError, "manual workflow dispatch"):
            check_code16_publication(self.root, "workflow_dispatch", "", "a" * 64)
        with self.assertRaisesRegex(ValueError, "SHA256"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "invalid")
        with self.assertRaisesRegex(ValueError, "artifact lock"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_release_manifest_is_exact_and_does_not_restore_parked_sources(self):
        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].append("https://kagane.moe")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        invalid = copy.deepcopy(EXPECTED_MANIFEST)
        invalid["permissions"]["network"]["origins"].append("https://onisaga.com")
        self.write_manifest(invalid)
        with self.assertRaisesRegex(ValueError, "exact reviewed release manifest"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_review_lock_requires_green_provider_host_and_package_integration(self):
        self.write_manifest(EXPECTED_MANIFEST)
        lock = {
            "reviewStatus": "approved",
            "versionCode": 16,
            "versionName": "0.7.3",
            "artifactSha256": "a" * 64,
            "priorSequence": 40,
            "priorCode15Sha256": "5a30a5001392276280f484ca07547fd99d6d4322f494d6e1792177dec6662e97",
        }
        review = self.root / "review/mangaall-code16/approved-artifact.json"
        review.parent.mkdir(parents=True)
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Green CI heads"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        lock.update(providerCiHead="b" * 64, hostCiHead="c" * 40)
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Green CI heads"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

        lock["providerCiHead"] = "b" * 40
        review.write_text(json.dumps(lock), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "run IDs"):
            check_code16_publication(self.root, "workflow_dispatch", APPROVAL, "a" * 64)

    def test_code15_approval_cannot_authorize_code16_and_vice_versa(self):
        self.write_manifest(EXPECTED_MANIFEST)
        with self.assertRaisesRegex(ValueError, "Earlier generation approvals"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code15_approval="PUBLISH_MANGAALL_CODE15",
                code15_sha="a" * 64,
                code16_approval=APPROVAL,
                code16_sha="b" * 64,
            )

        code15 = copy.deepcopy(EXPECTED_MANIFEST)
        code15["version"] = {"name": "0.7.2", "code": 15}
        code15["publication"] = "release"
        self.write_manifest(code15)
        with self.assertRaisesRegex(ValueError, "Code16 authorization cannot apply"):
            check_mangaall_publication(
                self.root,
                event="workflow_dispatch",
                code16_approval=APPROVAL,
                code16_sha="a" * 64,
            )


if __name__ == "__main__":
    unittest.main()
