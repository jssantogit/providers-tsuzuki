#!/usr/bin/env python3
"""Validate public GitHub CI evidence independently before signing code18."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

from mangaall_code18_publication_gate import REVIEW_FILE, GIT_SHA, HEX

PROVIDERS = "jssantogit/providers-tsuzuki"
HOST = "jssantogit/tsuzuki"
PROVIDER_JOBS = {
    "Code18 cumulative Provider package preflight (offline)",
    "Historical code17 reviewed package and gate (offline)",
    "Historical Code16 exact package and publication regression (offline)",
}
HOST_JOBS = {"Kotlin Compile", "Format", "Unit Tests", "SQLDelight Migrations"}
INTEGRATION_JOBS = {
    "Host code18 compatibility with published provider code17",
    "Host code18 exact candidate package integration",
}


def fetch_json(url):
    headers = {"Accept": "application/vnd.github+json",
               "User-Agent": "Tsuzuki-Code18-Publication-Gate"}
    if url.startswith("https://api.github.com/") and os.environ.get("GH_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    request = Request(url, headers=headers)
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def require_successful_run(fetch, repo, run_id, head, workflow, required_jobs):
    if type(run_id) is not int or run_id <= 0 or not isinstance(head, str) or not GIT_SHA.fullmatch(head):
        raise ValueError("Code18 CI evidence requires an exact run and Git SHA")
    root = f"https://api.github.com/repos/{repo}/actions/runs/{run_id}"
    run = fetch(root)
    if (
        run.get("id") != run_id
        or run.get("head_sha") != head
        or run.get("path", "").split("@", 1)[0] != workflow
        or run.get("status") != "completed"
        or run.get("conclusion") != "success"
    ):
        raise ValueError(f"Code18 CI run does not prove the reviewed commit: {repo} #{run_id}")
    jobs = fetch(root + "/jobs?filter=latest&per_page=100")
    successful = {job["name"] for job in jobs["jobs"]
                  if job.get("status") == "completed" and job.get("conclusion") == "success"}
    if not required_jobs.issubset(successful):
        raise ValueError(f"Code18 CI mandatory jobs missing or not successful: {repo} #{run_id}")


def verify_evidence(approval, fetch=fetch_json):
    digest = approval.get("artifactSha256")
    if not isinstance(digest, str) or not HEX.fullmatch(digest):
        raise ValueError("Code18 evidence requires the exact artifact SHA256")
    provider_head = approval["providerCiHead"]
    host_head = approval["hostCiHead"]
    provider_run = approval["providerCiRun"]
    require_successful_run(fetch, PROVIDERS, provider_run, provider_head,
                           ".github/workflows/ci.yml", PROVIDER_JOBS)
    if approval["hostPackageIntegrationRun"] != approval["hostCiRun"]:
        raise ValueError("Code18 requires candidate integration in the same consolidated Host run")
    require_successful_run(fetch, HOST, approval["hostCiRun"], host_head,
                           ".github/workflows/mangaall-code18-host-ci.yml", HOST_JOBS | INTEGRATION_JOBS)
    pin = fetch(f"https://raw.githubusercontent.com/{HOST}/{host_head}/.github/mangaall-code18-integration.json")
    if pin != {"providerCommit": provider_head, "artifactSha256": digest, "providerCiRun": provider_run}:
        raise ValueError("Code18 Host integration pin differs from the reviewed artifact")
    if approval.get("providerCiConclusion") != "success" or approval.get("hostCiConclusion") != "success" or approval.get("hostPackageIntegration") != "success":
        raise ValueError("Code18 approval requires Green Provider, Host and package integration evidence")


if __name__ == "__main__":
    verify_evidence(json.loads(Path(REVIEW_FILE).read_text(encoding="utf-8")))
    print("CODE18_REVIEWED_CI_EVIDENCE=PASS")
