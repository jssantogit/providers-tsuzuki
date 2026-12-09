#!/usr/bin/env python3
"""Build a future MangaALL code11 candidate ONLY in memory for offline tests.

No CLI flag writes a .tsz, changes providers/, updates dist/, signs or publishes.
The code10 source tree remains untouched and hash-pinned. The in-memory code11
candidate retains all three sources, adds MangaDex PT/ES facets with scoped
cursors, preserves unnumbered observations, and routes MangaDot chapter pages
through the manifest-gated native snapshot service.
"""
import hashlib
import io
import json
from pathlib import Path
import zipfile

from build_provider import (
    MAX_ENTRIES,
    MAX_ENTRY_BYTES,
    MAX_TOTAL_BYTES,
    package_files,
)

SOURCE_MANIFEST_SHA = "419aa730ec6eb41e9bb854f872c6daf4efb47152"
SOURCE_MAIN_SHA = "537004106dffceee6012852feca47cb2b6e2cf52"
SOURCE_ROUTER_SHA = "8f23134ab1f0c2b2aacb9615400906d564056340"
SOURCE_MANGADOT_SHA = "c665cd883a3d7caee277781c00d57fd835799402"
SOURCE_MANGADEX_SHA = "7c3677b59b9bf50df17148d0221ec8b05f43fea7"
SOURCE_BRIDGE_SHA = "8f64a7e1374613c137bb35c779a666d8c86195d3"

ORIGINAL_IMPORT = b'from "./modules/sources/mangadot/main.js";'
FUTURE_IMPORT = b'from "./modules/sources/mangadot/future-main.js";'
FUTURE_MAIN_PATH = "modules/sources/mangadot/future-main.js"
FUTURE_BRIDGE_PATH = "modules/sources/mangadot/future-native-bridge.js"
BRIDGE_SOURCE = "tooling/mangaall_future_native_chapter_bridge.mjs"

FUTURE_MAIN = b"""/*
 * NONSHIPPING overlay. Uses the SAME three-source product/router; changes
 * only the MangaDot reading.chapters adapter. Lookup and Reader pages stay
 * on the original source module. This does not grant editorial authority.
 */
import original from "./main.js";
import { futureMangaDotChaptersViaNativeHost } from "./future-native-bridge.js";
export default {
  reading: {
    ...original.reading,
    chapters: (input) => futureMangaDotChaptersViaNativeHost(
      input, globalThis.tsuzuki?.mangaAllChapterSnapshot,
    ),
  },
};
"""




def replace_once(text: str, old: str, new: str, label: str) -> str:
    if text.count(old) != 1:
        raise ValueError("Future code11 patch drift or ambiguity: " + label)
    return text.replace(old, new, 1)


def patch_file(files: dict[str, bytes], path: str, patches: list[tuple[str, str, str]]) -> None:
    text = files[path].decode("utf-8")
    for old, new, label in patches:
        text = replace_once(text, old, new, label)
    files[path] = text.encode("utf-8")


def apply_future_coverage_contract(files: dict[str, bytes]) -> None:
    """Apply PT/ES MangaDex facets and lossless unnumbered observations to code11 only."""
    patch_file(
        files,
        "modules/router.js",
        [
            (
                'mangadex: new Set(["en", "pt-br"]),',
                'mangadex: new Set(["en", "pt-br", "pt", "es"]),',
                "MangaDex source language set",
            ),
            (
                "const allPending = deferred ? deferred.pending : lookupState(input?.cursor);",
                """const newFacet = language === "pt" || language === "es";
      let scopedCursor = input?.cursor;
      if (!deferred && scopedCursor != null && newFacet) {
        let state;
        try { state = JSON.parse(scopedCursor); } catch { invalidCursor(); }
        if (typeof scopedCursor !== "string" || scopedCursor.length > MAX_CURSOR_LENGTH ||
            state?.v !== 3 || state.facet !== language ||
            Object.keys(state).length !== 3 || !Object.hasOwn(state, "remaining")) invalidCursor();
        scopedCursor = JSON.stringify({ v: 1, remaining: state.remaining });
      }
      const allPending = deferred ? deferred.pending : lookupState(scopedCursor);""",
                "facet-scoped lookup cursor input",
            ),
            (
                '? JSON.stringify({ v: 1, remaining }) : null;',
                '? JSON.stringify(newFacet ? { v: 3, facet: language, remaining } : { v: 1, remaining }) : null;',
                "facet-scoped lookup cursor output",
            ),
        ],
    )
    patch_file(
        files,
        "modules/sources/mangadex/modules/mangadex.js",
        [
            (
                'const LANGUAGES = new Set(["en", "pt-br"]);',
                'const LANGUAGES = new Set(["en", "pt-br", "pt", "es"]);',
                "MangaDex adapter language set",
            ),
            (
                "function offsetFromCursor(cursor) {",
                """function isNewFacet(language) { return language === "pt" || language === "es"; }

function offsetFromCursor(cursor, language, lane, scope = "") {""",
                "facet cursor parser signature",
            ),
            (
                "const value = String(cursor);",
                """let value = String(cursor);
  if (isNewFacet(language)) {
    const prefix = lane + ":" + language + ":" + (scope ? scope + ":" : "");
    if (!value.startsWith(prefix)) throw new Error("MangaAll invalid cursor");
    value = value.slice(prefix.length);
  }""",
                "facet cursor validation",
            ),
            (
                "function expectPage(data, offset, size) {",
                """function scopedCursor(cursor, language, lane, scope = "") {
  return cursor != null && isNewFacet(language)
    ? lane + ":" + language + ":" + (scope ? scope + ":" : "") + cursor : cursor;
}

function expectPage(data, offset, size) {""",
                "facet cursor encoder",
            ),
            (
                'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/manga",',
                """const language = input?.requestedLanguage;
  if (language != null && !LANGUAGES.has(language)) throw new Error("MangaAll unsupported language");
  const offset = offsetFromCursor(input?.cursor, language, "lookup");
  const response = await getMangaDexJson("/manga",""",
                "facet-scoped MangaDex lookup",
            ),
            (
                "const nextCursor = expectPage(response, offset, SEARCH_PAGE_SIZE);",
                'const nextCursor = scopedCursor(expectPage(response, offset, SEARCH_PAGE_SIZE), language, "lookup");',
                "facet-scoped MangaDex lookup continuation",
            ),
            (
                'const offset = offsetFromCursor(input?.cursor);\n  const response = await getMangaDexJson("/chapter",',
                """const offset = offsetFromCursor(input?.cursor, language, "chapters", mangaId);
  const response = await getMangaDexJson("/chapter",""",
                "facet-scoped MangaDex chapter cursor",
            ),
            (
                "const nextCursor = expectPage(response, offset, CHAPTER_PAGE_SIZE);",
                'const nextCursor = scopedCursor(expectPage(response, offset, CHAPTER_PAGE_SIZE), language, "chapters", mangaId);',
                "facet-scoped MangaDex chapter continuation",
            ),
            (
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
                "coverage counts unnumbered source rows without inventing numeric bounds",
            ),
            (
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
                "MangaDex chapter preserves unnumbered source row",
            ),
        ],
    )
    bridge = files[FUTURE_BRIDGE_PATH].decode("utf-8")
    bridge = replace_once(
        bridge,
        """       typeof row.rawLabel!=='string'||row.rawLabel.length>4096||
       typeof row.rawNumber!=='number'||!Number.isFinite(row.rawNumber)||
       row.rawNumber<0||""",
        """       typeof row.rawLabel!=='string'||row.rawLabel.length===0||row.rawLabel.length>4096||
       (row.rawNumber!==null&&(typeof row.rawNumber!=='number'||
         !Number.isFinite(row.rawNumber)||row.rawNumber<0))||""",
        "native bridge accepts explicit null rawNumber",
    )
    files[FUTURE_BRIDGE_PATH] = bridge.encode("utf-8")


def apply_future_mangafire_transport(files: dict[str, bytes]) -> None:
    """Align only future MangaFire transport with direct fail-closed source calls."""
    patch_file(files, "modules/sources/mangafire/modules/api.js", [("async function browserJson(url) {\n  if (!globalThis.tsuzuki?.browser?.readText) {\n    throw new Error(\"MangaFire challenge requires the Browser Host Service\");\n  }\n  const body = await globalThis.tsuzuki.browser.readText(url, \"body\");\n  return parseJsonBody(body.trim());\n}\n\nexport async function apiJson(path, params = {}) {\n  const url = signedApiUrl(BASE_URL, path, pairsFromObject(params));\n  const responseJson = await globalThis.tsuzuki.http.request(\n    \"GET\",\n    url,\n    JSON.stringify({ Accept: \"application/json\" }),\n  );\n  const response = JSON.parse(responseJson);\n\n  if (response.statusCode >= 200 && response.statusCode < 300) {\n    try {\n      return parseJsonBody(response.body);\n    } catch (error) {\n      const htmlChallenge = typeof response.body === \"string\" &&\n        /^\\s*(?:<!doctype\\s+html|<html(?:\\s|>))/i.test(response.body);\n      if (!error.challengeRequired && !htmlChallenge) throw error;\n      try {\n        return await browserJson(url);\n      } catch {\n        // HTML or JSON challenge was observed in a successful HTTP wrapper.\n        // The fallback did not clear it; do not report an ordinary empty\n        // source result or leak Browser Host error text across the boundary.\n        const challenge = new Error(\"MangaFire challenge required\");\n        challenge.challengeRequired = true;\n        challenge.httpStatus = response.statusCode;\n        throw challenge;\n      }\n    }\n  }\n\n  if (response.statusCode === 403) {\n    try {\n      return await browserJson(url);\n    } catch {\n      // The source explicitly returned 403. Preserve only that status and a\n      // closed challenge cause; do not leak Browser Host text, URLs or cookies.\n      const challenge = new Error(\"MangaFire challenge required\");\n      challenge.challengeRequired = true;\n      challenge.httpStatus = 403;\n      throw challenge;\n    }\n  }\n\n  throw new Error(`MangaFire API request failed with HTTP ${response.statusCode}`);\n}\n\n", "// Future candidate: direct HTTP only, no Browser Host fallback on denial.\nexport function isTerminalMangaFireFailure(error) {\n  return error?.challengeRequired === true ||\n    [401, 403, 404, 429].includes(error?.httpStatus);\n}\n\nexport async function apiJson(path, params = {}) {\n  const url = signedApiUrl(BASE_URL, path, pairsFromObject(params));\n  const responseJson = await globalThis.tsuzuki.http.request(\n    \"GET\",\n    url,\n    JSON.stringify({ Accept: \"application/json\" }),\n  );\n  let response;\n  try { response = JSON.parse(responseJson); }\n  catch { throw new SyntaxError(\"MangaFire invalid HTTP response\"); }\n  const status = response?.statusCode;\n  if (!Number.isInteger(status) || status < 100 || status > 599) {\n    throw new SyntaxError(\"MangaFire invalid HTTP status\");\n  }\n  if (status < 200 || status >= 300) {\n    const error = new Error(\"MangaFire API request failed with HTTP \" + status);\n    error.httpStatus = status;\n    if (status === 403) error.challengeRequired = true;\n    throw error;\n  }\n  if (typeof response.body !== \"string\" || response.body.length > 1024 * 1024) {\n    throw new SyntaxError(\"MangaFire invalid response size\");\n  }\n  try { return parseJsonBody(response.body); }\n  catch (error) {\n    if (error?.challengeRequired === true ||\n        /^\\s*(?:<!doctype\\s+html|<html(?:\\s|>))/i.test(response.body)) {\n      const blocked = new Error(\"MangaFire challenge required\");\n      blocked.challengeRequired = true;\n      blocked.httpStatus = status;\n      throw blocked;\n    }\n    throw new SyntaxError(\"MangaFire invalid JSON\");\n  }\n}\n\n", "direct HTTP without Browser Host")])
    patch_file(files, "modules/sources/mangafire/main.js", [("import { BASE_URL, chaptersForTitle, pagesForChapter, searchTitles, titleDetails }", "import { BASE_URL, chaptersForTitle, pagesForChapter, searchTitles, titleDetails, isTerminalMangaFireFailure }", "terminal status helper")])
    patch_file(files, "modules/sources/mangafire/main.js", [("  } catch (error) {\n    // A failing optional detail lookup", "  } catch (error) {\n    if (isTerminalMangaFireFailure(error)) throw error;\n    // A failing optional detail lookup", "stop optional detail queries after refusal")])
    patch_file(files, "modules/sources/mangafire/main.js", [("  } catch (error) {\n    // The chapter API may fail or challenge", "  } catch (error) {\n    if (isTerminalMangaFireFailure(error)) throw error;\n    // The chapter API may fail or challenge", "stop optional coverage after refusal")])
    patch_file(files, "modules/sources/mangafire/main.js", [("        await Promise.all(contenders.slice(0, MAX_COVERAGE_PROBES).map(async (item) => {\n          Object.assign(item, await sourceCoveragePreview(item.externalWorkId));\n        }));", "        for (const item of contenders.slice(0, MAX_COVERAGE_PROBES)) {\n          Object.assign(item, await sourceCoveragePreview(item.externalWorkId));\n        }", "sequential optional coverage probes")])
    patch_file(files, "modules/router.js", [("      const exhausted = replies.filter((reply) => reply.failure && reply.retried);", "      const terminalMangaFire = (reply) => reply.source === \"mangafire\" &&\n        (reply.error.code === \"CHALLENGE_BLOCKED\" || [401, 403, 404, 429].includes(reply.error.status));\n      const exhausted = replies.filter((reply) => reply.failure && (reply.retried || terminalMangaFire(reply)));", "no replay on MangaFire terminal refusal")])
    patch_file(files, "modules/router.js", [("replies.filter((reply) => reply.failure && !reply.retried)", "replies.filter((reply) => reply.failure && !reply.retried && !terminalMangaFire(reply))", "exclude terminal failures from retry cursor")])
    patch_file(files, "modules/v2-candidate.js", [("            return page; // no mutation of original adapter response", "            if (source === \"mangafire\" && (observed.failure.code === \"CHALLENGE_BLOCKED\" ||\n                [401, 403, 404, 429].includes(observed.failure.httpStatus))) observed.failure.retryable = false;\n            return page; // no mutation of original adapter response", "V2 terminal envelope")])
    patch_file(files, "modules/v2-candidate.js", [("          observed.failure = classifiedFailure(error);\n          throw error;", "          observed.failure = classifiedFailure(error);\n          if (source === \"mangafire\" && (observed.failure.code === \"CHALLENGE_BLOCKED\" ||\n              [401, 403, 404, 429].includes(observed.failure.httpStatus))) observed.failure.retryable = false;\n          throw error;", "V2 terminal thrown error")])


def git_blob_sha(content: bytes) -> str:
    return hashlib.sha1(
        b"blob " + str(len(content)).encode("ascii") + b"\0" + content
    ).hexdigest()


def unsigned_candidate_zip(repo_root: Path) -> bytes:
    """Create deterministic, bounded unsigned ZIP bytes; never install them."""
    source = repo_root / "providers" / "mangaall"
    manifest, paths = package_files(source)
    if (
        manifest.get("id") != "app.tsuzuki.mangaall"
        or manifest.get("version") != {"name": "0.5.5", "code": 10}
        or manifest.get("minHostApi") != 1
        or manifest.get("permissions", {}).get("storage", {}).get("enabled") is not False
        or manifest.get("publication") != "release"
        or manifest.get("permissions", {}).get("mangaAllChapterSnapshot") is not None
    ):
        raise ValueError("Expected original published code10 manifest, no new grant")

    files = {name: path.read_bytes() for name, path in paths}
    verified = {
        "manifest.json": SOURCE_MANIFEST_SHA,
        "main.js": SOURCE_MAIN_SHA,
        "modules/router.js": SOURCE_ROUTER_SHA,
        "modules/sources/mangadot/modules/mangadot.js": SOURCE_MANGADOT_SHA,
        "modules/sources/mangadex/modules/mangadex.js": SOURCE_MANGADEX_SHA,
        "modules/sources/mangafire/modules/api.js": "cc231fa2ed0045e4924eedc07e039ccb102cc22f",
        "modules/sources/mangafire/main.js": "dac3229797e4fcb78c008b0b8ccfbc2c0e997b1c",
        "modules/v2-candidate.js": "512a48efcd90378ff0e467abb38f2ac62308ce77",
    }
    for name, pinned_sha in verified.items():
        if git_blob_sha(files[name]) != pinned_sha:
            raise ValueError("Code10 source pin drifted: " + name)

    if files["main.js"].count(ORIGINAL_IMPORT) != 1:
        raise ValueError("Original MangaDot top-level import is not unique")
    files["main.js"] = files["main.js"].replace(ORIGINAL_IMPORT, FUTURE_IMPORT)
    files[FUTURE_MAIN_PATH] = FUTURE_MAIN
    files[FUTURE_BRIDGE_PATH] = (repo_root / BRIDGE_SOURCE).read_bytes()
    if git_blob_sha(files[FUTURE_BRIDGE_PATH]) != SOURCE_BRIDGE_SHA:
        raise ValueError("Future bridge source pin drifted")
    apply_future_coverage_contract(files)
    apply_future_mangafire_transport(files)
    if b"Buffer.byteLength" in files[FUTURE_BRIDGE_PATH] or b"from 'node:" in files[FUTURE_BRIDGE_PATH]:
        raise ValueError("Future bridge must not import Node runtime APIs")

    runtime_manifest = {k: v for k, v in manifest.items() if k != "publication"}
    runtime_manifest["version"] = {"name": "0.6.0-unsigned-research", "code": 11}
    runtime_manifest["minHostApi"] = 2
    runtime_manifest["permissions"]["browser"]["origins"] = []
    runtime_manifest["permissions"]["mangaAllChapterSnapshot"] = {"enabled": True}
    runtime_manifest["contentLanguages"] = ["en", "pt-br", "pt", "es"]
    files["manifest.json"] = json.dumps(
        runtime_manifest, ensure_ascii=False, indent=2
    ).encode("utf-8")

    if len(files) > MAX_ENTRIES or any(len(b) > MAX_ENTRY_BYTES for b in files.values()):
        raise ValueError("Future unsigned package exceeds per-entry budget")
    if sum(map(len, files.values())) > MAX_TOTAL_BYTES:
        raise ValueError("Future unsigned package exceeds total uncompressed budget")

    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zipf:
        for relative, body in sorted(files.items()):
            path = zipfile.ZipInfo(relative, date_time=(1980, 1, 1, 0, 0, 0))
            path.compress_type = zipfile.ZIP_DEFLATED
            path.external_attr = 0o100644 << 16
            zipf.writestr(path, body)
    return output.getvalue()


if __name__ == "__main__":
    repo_root = Path(__file__).resolve().parent.parent
    blob = unsigned_candidate_zip(repo_root)
    print(
        "MANGAALL_FUTURE_CODE11|memory_only=TRUE|unsigned=TRUE|"
        "three_source_router=RETAINED|mangadex_facets=EN_PTBR_PT_ES|"
        "unnumbered=OBSERVED|code10=PINNED|"
        "sha256=" + hashlib.sha256(blob).hexdigest()
    )
