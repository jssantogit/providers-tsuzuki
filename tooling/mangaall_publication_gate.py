#!/usr/bin/env python3
"""Route to the independently reviewed pre-signature gate for each generation.

The already published P-256/code9 gate must not be repurposed for code10.
Every branch is fail-closed; this entry point does not sign or publish.
"""
import json
import os
import pathlib

from mangaall_code9_publication_gate import check_code9_publication
from mangaall_code10_publication_gate import check_code10_publication
from mangaall_code11_publication_gate import check_code11_publication
from mangaall_code13_publication_gate import check_code13_publication
from mangaall_code14_publication_gate import check_code14_publication
from mangaall_code15_publication_gate import check_code15_publication
from mangaall_code16_publication_gate import check_code16_publication
from mangaall_code17_publication_gate import check_code17_publication
from mangaall_code18_publication_gate import check_code18_publication
from mangaall_code19_publication_gate import check_code19_publication

ROOT = pathlib.Path(__file__).resolve().parents[1]


def check_mangaall_publication(root, *, event, code9_approval="", code10_approval="", code10_sha="",
                              code11_approval="", code11_sha="", code13_approval="", code13_sha="",
                              code14_approval="", code14_sha="", code15_approval="", code15_sha="",
                              code16_approval="", code16_sha="", code17_approval="", code17_sha="",
                              code18_approval="", code18_sha="", code19_approval="", code19_sha=""):
    root = pathlib.Path(root)
    manifest = json.loads((root / "providers/mangaall/manifest.json").read_text(encoding="utf-8"))
    code = manifest.get("version", {}).get("code")
    if type(code) is not int:
        raise ValueError("MangaAll publication gate requires integer version code")
    if code == 19:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha, code14_approval, code14_sha, code15_approval, code15_sha,
                code16_approval, code16_sha, code17_approval, code17_sha, code18_approval, code18_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code19")
        return check_code19_publication(root, event, code19_approval, code19_sha)
    if code19_approval or code19_sha:
        raise ValueError("Code19 authorization cannot apply to other versions")
    if code == 18:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha, code14_approval, code14_sha, code15_approval, code15_sha,
                code16_approval, code16_sha, code17_approval, code17_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code18")
        return check_code18_publication(root, event, code18_approval, code18_sha)
    if code18_approval or code18_sha:
        raise ValueError("Code18 authorization cannot apply to other versions")
    if code == 17:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha, code14_approval, code14_sha, code15_approval, code15_sha,
                code16_approval, code16_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code17")
        return check_code17_publication(root, event, code17_approval, code17_sha)
    if code17_approval or code17_sha:
        raise ValueError("Code17 authorization cannot apply to other versions")
    if code == 16:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha, code14_approval, code14_sha, code15_approval, code15_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code16")
        return check_code16_publication(root, event, code16_approval, code16_sha)
    if code16_approval or code16_sha:
        raise ValueError("Code16 authorization cannot apply to other versions")
    if code == 15:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha, code14_approval, code14_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code15")
        return check_code15_publication(root, event, code15_approval, code15_sha)
    if code15_approval or code15_sha:
        raise ValueError("Code15 authorization cannot apply to other versions")
    if code == 14:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha,
                code13_approval, code13_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code14")
        return check_code14_publication(root, event, code14_approval, code14_sha)
    if code14_approval or code14_sha:
        raise ValueError("Code14 authorization cannot apply to other versions")
    if code == 13:
        if any((code9_approval, code10_approval, code10_sha, code11_approval, code11_sha)):
            raise ValueError("Earlier generation approvals cannot authorize code13")
        return check_code13_publication(root, event, code13_approval, code13_sha)
    if code13_approval or code13_sha:
        raise ValueError("Code13 authorization cannot apply to other versions")
    if code == 11:
        if code9_approval or code10_approval or code10_sha:
            raise ValueError("Earlier generation approval cannot authorize code11")
        return check_code11_publication(root, event, code11_approval, code11_sha)
    if code11_approval or code11_sha:
        raise ValueError("Code11 authorization cannot apply to other versions")
    if code == 10:
        if code9_approval:
            raise ValueError("Historical code9 authorization is invalid for code10")
        return check_code10_publication(root, event, code10_approval, code10_sha)
    if code10_approval or code10_sha:
        raise ValueError("Code10 authorization cannot apply to historical code9")
    if code > 10:
        raise ValueError("Newer MangaAll version requires a separately reviewed release gate")
    return check_code9_publication(root, event, code9_approval)


if __name__ == "__main__":
    state = check_mangaall_publication(
        ROOT, event=os.environ.get("MANGAALL_RELEASE_EVENT", ""),
        code9_approval=os.environ.get("MANGAALL_CODE9_AUTHORIZATION", ""),
        code10_approval=os.environ.get("MANGAALL_CODE10_AUTHORIZATION", ""),
        code10_sha=os.environ.get("MANGAALL_CODE10_APPROVED_SHA256", ""),
        code11_approval=os.environ.get("MANGAALL_CODE11_AUTHORIZATION", ""),
        code11_sha=os.environ.get("MANGAALL_CODE11_APPROVED_SHA256", ""),
        code13_approval=os.environ.get("MANGAALL_CODE13_AUTHORIZATION", ""),
        code13_sha=os.environ.get("MANGAALL_CODE13_APPROVED_SHA256", ""),
        code14_approval=os.environ.get("MANGAALL_CODE14_AUTHORIZATION", ""),
        code14_sha=os.environ.get("MANGAALL_CODE14_APPROVED_SHA256", ""),
        code15_approval=os.environ.get("MANGAALL_CODE15_AUTHORIZATION", ""),
        code15_sha=os.environ.get("MANGAALL_CODE15_APPROVED_SHA256", ""),
        code16_approval=os.environ.get("MANGAALL_CODE16_AUTHORIZATION", ""),
        code16_sha=os.environ.get("MANGAALL_CODE16_APPROVED_SHA256", ""),
        code17_approval=os.environ.get("MANGAALL_CODE17_AUTHORIZATION", ""),
        code17_sha=os.environ.get("MANGAALL_CODE17_APPROVED_SHA256", ""),
        code18_approval=os.environ.get("MANGAALL_CODE18_AUTHORIZATION", ""),
        code18_sha=os.environ.get("MANGAALL_CODE18_APPROVED_SHA256", ""),
        code19_approval=os.environ.get("MANGAALL_CODE19_AUTHORIZATION", ""),
        code19_sha=os.environ.get("MANGAALL_CODE19_APPROVED_SHA256", ""),
    )
    print("MANGAALL_PRE_SIGNATURE_RELEASE_GATE|outcome=" + state)
