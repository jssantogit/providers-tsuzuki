import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Historical release approval remains tied exclusively to code10. The new
// code13 candidate is explicitly development-only; no release approval is
// inferred from a historical lock or a higher version number.
export function assertUnifiedManifestContract(manifest, root = process.cwd()) {
  assert.equal(manifest.id, "app.tsuzuki.mangaall");
  assert.equal(manifest.name, "MangaAll");
  const lock = path.join(root, "review/mangaall-code10/approved-artifact.json");
  const hasLock = fs.existsSync(lock);
  if (hasLock) {
    const approval = JSON.parse(fs.readFileSync(lock, "utf8"));
    assert.equal(approval.reviewStatus, "approved");
    assert.equal(approval.versionCode, 10);
    assert.equal(approval.artifactSha256,
      "bcdfd03ac18c3cfdd0517e08b58dde7efa1f5baa874e93002af28e518860f95f");
  }
  if (manifest.version.code === 10) {
    assert.ok(
      (manifest.publication === "development" && manifest.version.name === "0.5.5-dev") ||
      (manifest.publication === "release" && manifest.version.name === "0.5.5"),
    );
    assert.equal(hasLock, manifest.publication === "release");
    assert.deepEqual(manifest.contentLanguages, ["en", "pt-br"]);
  } else {
    assert.equal(manifest.version.code, 13);
    assert.ok(
      (manifest.publication === "development" && manifest.version.name === "0.7.0-dev") ||
      (manifest.publication === "release" && manifest.version.name === "0.7.0"),
      "code13 release identity must be explicit; publication still requires the signed release gate",
    );
    assert.equal(manifest.minHostApi, 2);
    assert.deepEqual(manifest.contentLanguages, ["en", "pt-br", "pt", "es"]);
    assert.equal(manifest.permissions.network.localNetwork, false);
    assert.deepEqual(manifest.permissions.browser.origins, []);
    assert.deepEqual(manifest.permissions.secrets, []);
  }
  assert.deepEqual(manifest.capabilities.map(v => v.id), [
    "reading.lookup", "reading.chapters", "reading.pages",
  ]);
}
