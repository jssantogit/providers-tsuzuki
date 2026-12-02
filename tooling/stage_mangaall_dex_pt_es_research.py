#!/usr/bin/env python3
"""Nonshipping MangaDex PT/ES fixture: copy pinned source; never edit or publish code10."""
import hashlib
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
PINS = {
    "manifest.json": "419aa730ec6eb41e9bb854f872c6daf4efb47152",
    "modules/router.js": "8f23134ab1f0c2b2aacb9615400906d564056340",
    "modules/sources/mangadex/modules/mangadex.js": "7c3677b59b9bf50df17148d0221ec8b05f43fea7",
}


def blob_sha(raw):
    return hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()


def replace_once(text, old, new):
    assert text.count(old) == 1, old
    return text.replace(old, new)


def stage(destination):
    source = ROOT / "providers/mangaall"
    assert not destination.exists()
    assert ROOT.resolve() not in destination.resolve().parents, "Use isolated temporary directory"
    for name, pin in PINS.items():
        assert blob_sha((source / name).read_bytes()) == pin, name
    shutil.copytree(source, destination)
    manifest = json.loads((destination / "manifest.json").read_text())
    assert manifest["version"]["code"] == 10 and manifest["publication"] == "release"
    assert manifest["contentLanguages"] == ["en", "pt-br"]
    manifest.pop("publication")
    manifest["version"] = {"name": "0.6.0-pt-es-offline-research", "code": 11}
    manifest["contentLanguages"] = ["en", "pt-br", "pt", "es"]
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (destination / "package.json").write_text('{"type":"module","private":true}\n')
    router = destination / "modules/router.js"
    text = router.read_text()
    text = replace_once(text, 'mangadex: new Set(["en", "pt-br"]),',
                         'mangadex: new Set(["en", "pt-br", "pt", "es"]),')
    # The existing V1 cursor remains compatible for the older facets.
    # New facets must use a V3 envelope explicitly bound to that facet.
    text = replace_once(text, 'const allPending = deferred ? deferred.pending : lookupState(input?.cursor);', '''
      const newFacet = language === "pt" || language === "es";
      let scopedCursor = input?.cursor;
      if (!deferred && scopedCursor != null && newFacet) {
        let state;
        try { state = JSON.parse(scopedCursor); } catch { invalidCursor(); }
        if (typeof scopedCursor !== "string" || scopedCursor.length > MAX_CURSOR_LENGTH ||
            state?.v !== 3 || state.facet !== language ||
            Object.keys(state).length !== 3 || !Object.hasOwn(state, "remaining")) invalidCursor();
        scopedCursor = JSON.stringify({ v: 1, remaining: state.remaining });
      }
      const allPending = deferred ? deferred.pending : lookupState(scopedCursor);'''.strip())
    text = replace_once(text, '? JSON.stringify({ v: 1, remaining }) : null;',
        '? JSON.stringify(newFacet ? { v: 3, facet: language, remaining } : { v: 1, remaining }) : null;')
    router.write_text(text)
    dex = destination / "modules/sources/mangadex/modules/mangadex.js"
    text = dex.read_text()
    text = replace_once(text, 'const LANGUAGES = new Set(["en", "pt-br"]);',
        'const LANGUAGES = new Set(["en", "pt-br", "pt", "es"]);')
    text = replace_once(text, 'function offsetFromCursor(cursor) {', '''
function isNewFacet(language) { return language === "pt" || language === "es"; }

function offsetFromCursor(cursor, language, lane, scope = "") {'''.strip())
    text = replace_once(text, 'const value = String(cursor);', '''
  let value = String(cursor);
  if (isNewFacet(language)) {
    const prefix = lane + ":" + language + ":" + (scope ? scope + ":" : "");
    if (!value.startsWith(prefix)) throw new Error("MangaAll invalid cursor");
    value = value.slice(prefix.length);
  }'''.strip())
    text = replace_once(text, 'function expectPage(data, offset, size) {', '''
function scopedCursor(cursor, language, lane, scope = "") {
  return cursor != null && isNewFacet(language)
    ? lane + ":" + language + ":" + (scope ? scope + ":" : "") + cursor : cursor;
}

function expectPage(data, offset, size) {'''.strip())
    text = replace_once(text, 'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/manga",', '''
const language = input?.requestedLanguage;
  if (language != null && !LANGUAGES.has(language)) throw new Error("MangaAll unsupported language");
  const offset = offsetFromCursor(input?.cursor, language, "lookup");
  const response = await getMangaDexJson("/manga",'''.strip())
    text = replace_once(text, 'const nextCursor = expectPage(response, offset, SEARCH_PAGE_SIZE);',
        'const nextCursor = scopedCursor(expectPage(response, offset, SEARCH_PAGE_SIZE), language, "lookup");')
    text = replace_once(text, 'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/chapter",',
        'const offset = offsetFromCursor(input?.cursor, language, "chapters", mangaId);\n  const response = await getMangaDexJson("/chapter",')
    text = replace_once(text, 'const nextCursor = expectPage(response, offset, CHAPTER_PAGE_SIZE);',
        'const nextCursor = scopedCursor(expectPage(response, offset, CHAPTER_PAGE_SIZE), language, "chapters", mangaId);')
    dex.write_text(text)
    for name, pin in PINS.items():
        assert blob_sha((source / name).read_bytes()) == pin, name
    print("MANGAALL_PT_ES_FIXTURE|shipping_unchanged=TRUE|source=mangadex|unsigned=TRUE")


if __name__ == "__main__":
    assert len(sys.argv) == 2
    stage(Path(sys.argv[1]))
