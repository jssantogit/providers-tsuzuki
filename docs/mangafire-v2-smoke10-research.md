# MangaFire v2 — Smoke10 research (nonshipping)

Smoke10: 237 SEARCH and 23 READER_ACCESS requests returned HTTP 404. No successful current MangaFire inventory was observed. Published code18 uses /api/titles and /api/chapters.

Upstream reference: keiyoushi/extensions-source commit 017bc3459f8e8c342391b64fb5ce992787b91f03, src/all/mangafire (MangaFire.kt and Dto.kt). It now uses /api/v2/titles, /api/v2/titles/{id}, /api/v2/titles/{id}/chapters and /api/v2/chapters/{id}; list data is data[], meta uses last_page/has_more, title IDs are id, and pages are data.pages.items. The reference also uses a changed transport/signing and encrypted-response protocol, so route replacement alone is not a validated fix.

Research only: route and strict DTO normalization for already authorized, decoded inputs. Fixtures are synthetic. No network, decryption, signing changes, anti-challenge code, permissions, package, manifest, publication, or signed index changes. Do not use the older signer with v2 without supported contract evidence. Live delivery, legacy IDs and cursor compatibility, page origin authorization and exact Host integration remain unverified.

Run: node tooling/test_mangafire_v2_contract.mjs
