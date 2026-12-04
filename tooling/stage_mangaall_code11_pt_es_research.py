#!/usr/bin/env python3
"""Stage a combined future code11 + MangaDex PT/ES fixture in a temporary directory only."""
import io
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tooling"))
from mangaall_future_code11_candidate import unsigned_candidate_zip  # noqa: E402


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("SOURCE_PIN_DRIFT_OR_AMBIGUOUS_PATCH: " + old[:100])
    return text.replace(old, new, 1)


def stage(destination):
    destination = destination.resolve()
    if destination.exists() or ROOT.resolve() in destination.parents:
        raise ValueError("Use a fresh temporary directory outside the repository")

    candidate = unsigned_candidate_zip(ROOT)
    with zipfile.ZipFile(io.BytesIO(candidate)) as archive:
        if archive.testzip() is not None:
            raise ValueError("FUTURE_CODE11_ZIP_INTEGRITY")
        archive.extractall(destination)

    manifest_path = destination / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if (
        manifest.get("id") != "app.tsuzuki.mangaall"
        or manifest.get("version", {}).get("code") != 11
        or manifest.get("publication") is not None
        or manifest.get("permissions", {}).get("mangaAllChapterSnapshot") != {"enabled": True}
    ):
        raise ValueError("Expected nonshipping future code11 candidate")
    manifest["contentLanguages"] = ["en", "pt-br", "pt", "es"]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    router_path = destination / "modules/router.js"
    router = router_path.read_text(encoding="utf-8")
    router = replace_once(
        router,
        'mangadex: new Set(["en", "pt-br"]),',
        'mangadex: new Set(["en", "pt-br", "pt", "es"]),',
    )
    router = replace_once(
        router,
        "const allPending = deferred ? deferred.pending : lookupState(input?.cursor);",
        """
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
      const allPending = deferred ? deferred.pending : lookupState(scopedCursor);
        """.strip(),
    )
    router = replace_once(
        router,
        '? JSON.stringify({ v: 1, remaining }) : null;',
        '? JSON.stringify(newFacet ? { v: 3, facet: language, remaining } : { v: 1, remaining }) : null;',
    )
    router_path.write_text(router, encoding="utf-8")

    dex_path = destination / "modules/sources/mangadex/modules/mangadex.js"
    dex = dex_path.read_text(encoding="utf-8")
    dex = replace_once(
        dex,
        'const LANGUAGES = new Set(["en", "pt-br"]);',
        'const LANGUAGES = new Set(["en", "pt-br", "pt", "es"]);',
    )
    dex = replace_once(
        dex,
        "function offsetFromCursor(cursor) {",
        """
function isNewFacet(language) { return language === "pt" || language === "es"; }

function offsetFromCursor(cursor, language, lane, scope = "") {
        """.strip(),
    )
    dex = replace_once(
        dex,
        "const value = String(cursor);",
        """
  let value = String(cursor);
  if (isNewFacet(language)) {
    const prefix = lane + ":" + language + ":" + (scope ? scope + ":" : "");
    if (!value.startsWith(prefix)) throw new Error("MangaAll invalid cursor");
    value = value.slice(prefix.length);
  }
        """.strip(),
    )
    dex = replace_once(
        dex,
        "function expectPage(data, offset, size) {",
        """
function scopedCursor(cursor, language, lane, scope = "") {
  return cursor != null && isNewFacet(language)
    ? lane + ":" + language + ":" + (scope ? scope + ":" : "") + cursor : cursor;
}

function expectPage(data, offset, size) {
        """.strip(),
    )
    dex = replace_once(
        dex,
        'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/manga",',
        """
const language = input?.requestedLanguage;
  if (language != null && !LANGUAGES.has(language)) throw new Error("MangaAll unsupported language");
  const offset = offsetFromCursor(input?.cursor, language, "lookup");
  const response = await getMangaDexJson("/manga",
        """.strip(),
    )
    dex = replace_once(
        dex,
        "const nextCursor = expectPage(response, offset, SEARCH_PAGE_SIZE);",
        'const nextCursor = scopedCursor(expectPage(response, offset, SEARCH_PAGE_SIZE), language, "lookup");',
    )
    dex = replace_once(
        dex,
        'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/chapter",',
        """
const offset = offsetFromCursor(input?.cursor, language, "chapters", mangaId);
  const response = await getMangaDexJson("/chapter",
        """.strip(),
    )
    dex = replace_once(
        dex,
        "const nextCursor = expectPage(response, offset, CHAPTER_PAGE_SIZE);",
        'const nextCursor = scopedCursor(expectPage(response, offset, CHAPTER_PAGE_SIZE), language, "chapters", mangaId);',
    )
    dex = replace_once(
        dex,
        """      const numbers = [];
      for (const chapter of page.data) {
        if (chapter?.type !== "chapter" || !ID_PATTERN.test(chapter.id || "") ||
            chapter.attributes?.translatedLanguage !== language ||
            chapter.attributes.externalUrl != null ||
            !Array.isArray(chapter.relationships) ||
            !chapter.relationships.some((relationship) =>
              relationship?.type === "manga" &&
              typeof relationship.id === "string" &&
              relationship.id.toLowerCase() === id)) continue;
        const number = numericChapter(text(chapter.attributes.chapter, 32));
        if (number == null || number < 0 || number * 1000 > 1000000000) continue;
        numbers.push(Math.round(number * 1000));
      }
      if (numbers.length) {
        return { ...evidence, coverageOutcome: "OBSERVED",
          coverageObservedCount: numbers.length,
          coverageMinMilli: Math.min(...numbers), coverageMaxMilli: Math.max(...numbers),
          coverageHasMore: page.total > offset + page.data.length };
      }""",
        """      const numbers = [];
      const seenChapterIds = new Set();
      let observedCount = 0;
      for (const chapter of page.data) {
        if (chapter?.type !== "chapter" || !ID_PATTERN.test(chapter.id || "") ||
            chapter.attributes?.translatedLanguage !== language ||
            chapter.attributes.externalUrl != null ||
            !Array.isArray(chapter.relationships) ||
            !chapter.relationships.some((relationship) =>
              relationship?.type === "manga" &&
              typeof relationship.id === "string" &&
              relationship.id.toLowerCase() === id) ||
            seenChapterIds.has(chapter.id)) continue;
        seenChapterIds.add(chapter.id);
        observedCount++;
        const number = numericChapter(text(chapter.attributes.chapter, 32));
        if (number == null || number < 0 || number * 1000 > 1000000000) continue;
        numbers.push(Math.round(number * 1000));
      }
      if (observedCount > 0) {
        return { ...evidence, coverageOutcome: "OBSERVED",
          coverageObservedCount: observedCount,
          coverageMinMilli: numbers.length ? Math.min(...numbers) : null,
          coverageMaxMilli: numbers.length ? Math.max(...numbers) : null,
          coverageHasMore: page.total > offset + page.data.length };
      }""",
    )
    dex = replace_once(
        dex,
        """    if (number === null || seen.has(item.id)) continue;
    seen.add(item.id);
    const title = text(attrs.title, 4096) || null;
    items.push({
      providerChapterId: SOURCE + ":" + item.id.toLowerCase(),
      rawLabel: "Ch. " + rawChapter + (title ? " - " + title.slice(0, 4000) : ""),
      rawNumber: number,""",
        """    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const title = text(attrs.title, 4096) || null;
    const rawLabel = rawChapter
      ? "Ch. " + rawChapter + (title ? " - " + title.slice(0, 4000) : "")
      : "Unnumbered source entry";
    items.push({
      providerChapterId: SOURCE + ":" + item.id.toLowerCase(),
      rawLabel,
      rawNumber: number,""",
    )
    dex_path.write_text(dex, encoding="utf-8")

    bridge_path = destination / "modules/sources/mangadot/future-native-bridge.js"
    bridge = bridge_path.read_text(encoding="utf-8")
    bridge = replace_once(
        bridge,
        """       typeof row.rawLabel!=='string'||row.rawLabel.length>4096||
       typeof row.rawNumber!=='number'||!Number.isFinite(row.rawNumber)||
       row.rawNumber<0||""",
        """       typeof row.rawLabel!=='string'||row.rawLabel.length===0||row.rawLabel.length>4096||
       (row.rawNumber!==null&&(typeof row.rawNumber!=='number'||
         !Number.isFinite(row.rawNumber)||row.rawNumber<0))||""",
    )
    bridge_path.write_text(bridge, encoding="utf-8")

    (destination / "package.json").write_text(
        '{"type":"module","private":true}\n', encoding="utf-8"
    )
    print(
        "MANGAALL_CODE11_PT_ES_FIXTURE|code11=UNSIGNED|native_mangadot=STAGED|"
        "mangadex_facets=EN_PTBR_PT_ES|code10=UNCHANGED|publication=NONE"
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: stage_mangaall_code11_pt_es_research.py TEMP_DIRECTORY")
    stage(Path(sys.argv[1]))
