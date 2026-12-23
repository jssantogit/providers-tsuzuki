import unittest

from verify_code19_ci import HOST, HOST_JOBS, INTEGRATION_JOBS, PROVIDERS, PROVIDER_JOBS, verify_evidence


class Code19CiEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.approval = {
            "providerCiHead": "a" * 40,
            "hostCiHead": "b" * 40,
            "providerCiRun": 1,
            "hostCiRun": 2,
            "hostPackageIntegrationRun": 2,
            "artifactSha256": "c" * 64,
            "providerCiConclusion": "success",
            "hostCiConclusion": "success",
            "hostPackageIntegration": "success",
        }
        self.responses = {}
        for repo, run_id, sha, workflow, names in (
            (PROVIDERS, 1, "a" * 40, "mangaall-code19-release-preflight.yml", PROVIDER_JOBS),
            (HOST, 2, "b" * 40, "mangaall-code19-host-ci.yml", HOST_JOBS | INTEGRATION_JOBS),
        ):
            url = f"https://api.github.com/repos/{repo}/actions/runs/{run_id}"
            self.responses[url] = {
                "id": run_id, "head_sha": sha, "path": ".github/workflows/" + workflow,
                "status": "completed", "conclusion": "success",
            }
            self.responses[url + "/jobs?filter=latest&per_page=100"] = {
                "jobs": [{"name": name, "status": "completed", "conclusion": "success"} for name in names],
            }
        self.pin_url = f"https://raw.githubusercontent.com/{HOST}/{'b' * 40}/.github/mangaall-code19-integration.json"
        self.responses[self.pin_url] = {
            "providerCommit": "a" * 40, "artifactSha256": "c" * 64, "providerCiRun": 1,
        }

    def verify(self):
        verify_evidence(self.approval, fetch=self.responses.__getitem__)

    def test_exact_successful_evidence(self):
        self.verify()

    def test_successful_run_for_other_head_is_not_evidence(self):
        self.responses[f"https://api.github.com/repos/{HOST}/actions/runs/2"]["head_sha"] = "d" * 40
        with self.assertRaisesRegex(ValueError, "does not prove"):
            self.verify()

    def test_skipped_host_job_cannot_replace_full_host_ci(self):
        jobs = self.responses[f"https://api.github.com/repos/{HOST}/actions/runs/2/jobs?filter=latest&per_page=100"]
        next(job for job in jobs["jobs"] if job["name"] == "Unit Tests")["conclusion"] = "skipped"
        with self.assertRaisesRegex(ValueError, "mandatory jobs"):
            self.verify()

    def test_integration_job_cannot_be_skipped(self):
        jobs = self.responses[f"https://api.github.com/repos/{HOST}/actions/runs/2/jobs?filter=latest&per_page=100"]
        next(job for job in jobs["jobs"] if job["name"] == "Host code19 exact candidate package integration")["conclusion"] = "skipped"
        with self.assertRaisesRegex(ValueError, "mandatory jobs"):
            self.verify()

    def test_other_package_digest_cannot_use_green_integration(self):
        self.responses[self.pin_url]["artifactSha256"] = "d" * 64
        with self.assertRaisesRegex(ValueError, "pin differs"):
            self.verify()


if __name__ == "__main__":
    unittest.main()
