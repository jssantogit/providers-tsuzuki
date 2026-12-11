import json
from pathlib import Path
import tempfile
import unittest

from mangaall_code13_publication_gate import check_code13_publication, APPROVAL

class Code13PublicationGateTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.manifest = self.root / "providers/mangaall/manifest.json"
        self.manifest.parent.mkdir(parents=True)

    def write(self, name, publication):
        self.manifest.write_text(json.dumps({
            "id": "app.tsuzuki.mangaall", "version": {"name": name, "code": 13},
            "publication": publication,
        }))

    def test_development_cannot_publish(self):
        self.write("0.7.0-dev", "development")
        self.assertEqual(check_code13_publication(self.root, "push", "", ""), "DEVELOPMENT_ONLY_NOT_SIGNED")
        with self.assertRaisesRegex(ValueError, "development"):
            check_code13_publication(self.root, "workflow_dispatch", APPROVAL, "a"*64)

    def test_release_needs_explicit_manual_approval_and_digest(self):
        self.write("0.7.0", "release")
        for event, approval, digest, error in [
            ("push", APPROVAL, "a"*64, "manual"),
            ("workflow_dispatch", "", "a"*64, "manual"),
            ("workflow_dispatch", APPROVAL, "invalid", "SHA256"),
            ("workflow_dispatch", APPROVAL, "a"*64, "lock"),
        ]:
            with self.subTest(event=event, approval=approval, digest=digest):
                with self.assertRaisesRegex(ValueError, error):
                    check_code13_publication(self.root, event, approval, digest)

    def test_release_name_cannot_reuse_development_identity(self):
        self.write("0.7.0-dev", "release")
        with self.assertRaisesRegex(ValueError, "reviewed release manifest"):
            check_code13_publication(self.root, "workflow_dispatch", APPROVAL, "a"*64)
