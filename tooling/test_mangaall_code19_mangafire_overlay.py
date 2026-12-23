import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

from build_provider import package_files
from mangaall_code19_mangafire_overlay import candidate_files, unsigned_candidate_zip, MODULE

ROOT = Path(__file__).resolve().parent.parent


class Code19MangaFireOverlayTest(unittest.TestCase):
    def test_only_mangafire_transport_and_development_manifest_change(self):
        manifest, paths = package_files(ROOT / "providers" / "mangaall")
        source = {name: path.read_bytes() for name, path in paths}
        candidate = candidate_files(ROOT)
        candidate_manifest = json.loads(candidate["manifest.json"])
        self.assertEqual(manifest["version"]["code"], 18)
        self.assertEqual(candidate_manifest["version"]["code"], 19)
        self.assertEqual(candidate_manifest["publication"], "development")
        self.assertEqual(candidate_manifest["permissions"], manifest["permissions"])
        self.assertEqual(candidate_manifest["capabilities"], manifest["capabilities"])
        self.assertEqual(candidate_manifest["contentLanguages"], manifest["contentLanguages"])
        self.assertNotIn(MODULE + "vrf.js", candidate)
        self.assertIn(b"createMangaFireV2Client", candidate[MODULE + "api.js"])
        self.assertEqual(
            set(source) - set(candidate),
            {MODULE + "vrf.js"},
        )
        self.assertEqual(
            set(candidate) - set(source),
            {MODULE + "v2-client.js", MODULE + "v2-contract.js"},
        )
        for name in set(source) & set(candidate) - {"manifest.json", MODULE + "api.js"}:
            self.assertEqual(source[name], candidate[name], name)
        self.assertEqual(unsigned_candidate_zip(ROOT), unsigned_candidate_zip(ROOT))

    def test_actual_candidate_source_runs_with_fixture_host(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with zipfile.ZipFile(io.BytesIO(unsigned_candidate_zip(ROOT))) as archive:
                archive.extractall(root)
            (root / "package.json").write_text('{"type":"module"}', encoding="utf-8")
            subprocess.run(
                ["node", str(ROOT / "tooling/test_mangaall_code19_mangafire_runtime.mjs"), str(root)],
                check=True,
                timeout=20,
            )


if __name__ == "__main__":
    unittest.main()
