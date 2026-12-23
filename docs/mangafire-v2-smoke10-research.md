# MangaFire v2 — Smoke10 research (nonshipping)

Smoke10: 237 SEARCH and 23 READER_ACCESS requests returned HTTP 404. No successful current MangaFire inventory was observed. Published code18 uses /api/titles and /api/chapters.

Upstream reference: keiyoushi/extensions-source tree at 017bc3459f8e8c342391b64fb5ce992787b91f03, src/all/mangafire (MangaFire.kt, Dto.kt, VrfSigner.kt). The API now uses /api/v2/titles, /api/v2/titles/{id}, /api/v2/titles/{id}/chapters and /api/v2/chapters/{id}; list data is data[], meta uses last_page/has_more, title IDs are id, and pages are data.pages.items. This is an observed third-party implementation, not an official API authorization or documentation. The signing and encrypted-response protocol has changed as well.

## Candidate adapter

- tooling/mangafire_v2_contract.mjs: strict normalization of authorized clear JSON only.
- tooling/mangafire_v2_client.mjs: injectable HTTP transport for the four operations, bounded body, exact routes, terminal errors, no retries, no browser fallback, no signing-key acquisition, no decryption, no challenge solver.
- tooling/test_mangafire_v2_adapter.mjs: uses the actual MangaALL source and router matching function with an injected fixture transport; exercises search, exact author and aliases, chapter pagination/cursors and date conversion, Reader, foreign chapter/edition, invalid response and access denial.

No production import, signed package, permissions, manifest or publication changed. The adapter is not an active source. IDs and pagination survive the fixtures but live legacy ID/cursor compatibility and authorized page origins are unverified. The normalizer and integrated fixture suite passed in a V8 harness using synthetic responses and assertion/query parsing shims; native Node/CI and physical smoke remain unexecuted.

Run on the research branch:
```sh
node tooling/test_mangafire_v2_contract.mjs
node tooling/test_mangafire_v2_adapter.mjs
node tooling/test_mangafire_v2_authorized_bridge.mjs
```

## Host transport preparation

Host candidate [54d562e](https://github.com/jssantogit/tsuzuki/commit/54d562eec8e5aed9c7864892961f2a5fb4b1dfeb) adds an internal bounded binary response path with opaque resources, no redirects or denial bodies, authenticated AES-GCM/raw-deflate/strict UTF-8 decoding, and v2 diagnostic route labels. It is not exposed to QuickJS and grants no new permissions. Host regressions are not compiled or run.

The research client now also supports an injectable authorized host bridge: sends one request, checks status/encoding, calls the host-side decoder or reader only on success, releases handles, and normalizes verified JSON. The callback fixtures passed in the V8 assertion shim harness; no real credentials, signing, network or response decode is performed by the JS bridge.

## Remaining blocker

Validate an explicitly supported and authorized v2 transport (including response encoding). Do not substitute the retired signer, scrape dynamic signing material, emulate CAPTCHA, or bypass an HTTP refusal. Without that transport, no live search/inventory/Reader recovery or code19 release can be asserted.
