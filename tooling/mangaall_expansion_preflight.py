"""Read-only preflight, not chapter retrieval or integration acceptance."""
import concurrent.futures
import json
import re
import socket
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urlparse
from pathlib import Path

PROBES = [
    ("Comix", "catalog", "https://comix.to/"),
    ("ManhwaWeb", "catalog", "https://manhwaweb.org/"),
    ("Manga Livre", "catalog", "https://mangalivre.to/manga/"),
    ("Atsumaru", "catalog", "https://atsu.moe/"),
    ("MangaToon", "pt catalog", "https://mangatoon.mobi/pt"),
    ("Comikey", "pt-BR catalog", "https://br.comikey.com/comics/"),
    ("Comikey", "Latna Saga metadata", "https://br.comikey.com/comics/latna-saga-a-jornada-do-rei-espadachim-webtoon/429/"),
    ("WEBTOON", "en catalog", "https://www.webtoons.com/en/"),
    ("WEBTOON", "es catalog", "https://www.webtoons.com/es/"),
    ("WEBTOON", "Omniscient Reader metadata", "https://www.webtoons.com/en/action/omniscient-reader/list?title_no=2154"),
    ("Kagane", "catalog", "https://kagane.moe/"),
    ("OniSaga", "catalog", "https://onisaga.com/"),
]
ALLOWED = {urlparse(url).hostname for _, _, url in PROBES}
LIMIT = 512 * 1024
class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.lang = None
        self.title = ""
        self.in_title = False
    def handle_starttag(self, tag, attrs):
        if tag == "html":
            self.lang = dict(attrs).get("lang")
        if tag == "title":
            self.in_title = True
    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
    def handle_data(self, data):
        if self.in_title:
            self.title += data

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def classify(status, text):
    if status in (401, 403, 429, 451):
        return "ACCESS_RESTRICTED"
    if 300 <= status < 400:
        return "REDIRECT_NOT_FOLLOWED"
    if status >= 500:
        return "UPSTREAM_ERROR"
    if status >= 400:
        return "HTTP_ERROR"
    if re.search(r"<title[^>]*>\s*(just a moment|access denied|attention required|verify you are human)", text, re.I):
        return "CHALLENGE"
    return "HTTP_OK_NOT_READER_VERIFIED"

def probe(item):
    provider, purpose, url = item
    row = {"provider": provider, "purpose": purpose, "url": url}
    start = time.monotonic()
    try:
        assert urlparse(url).scheme == "https" and urlparse(url).hostname in ALLOWED
        socket.getaddrinfo(urlparse(url).hostname, 443, type=socket.SOCK_STREAM)
        row["dns"] = "OK"
        req = urllib.request.Request(url, headers={"User-Agent": "TsuzukiCatalogMetadataAudit/1.0", "Accept": "text/html,application/xhtml+xml"})
        opener = urllib.request.build_opener(NoRedirect())
        try:
            with opener.open(req, timeout=20) as response:
                status = response.status
                content_type = response.headers.get("Content-Type", "")
                raw = response.read(LIMIT + 1) if "html" in content_type.lower() else b""
                text = raw[:LIMIT].decode(response.headers.get_content_charset() or "utf-8", errors="replace")
                row.update(status=status, content_type=content_type, sampled_bytes=min(len(raw), LIMIT), truncated=len(raw)>LIMIT)
                parser = Metadata()
                parser.feed(text)
                row.update(html_lang=parser.lang, title=" ".join(parser.title.split())[:180], outcome=classify(status, text))
        except urllib.error.HTTPError as error:
            row.update(status=error.code, outcome=classify(error.code, ""))
            if 300 <= error.code < 400:
                row["redirect_host"] = urlparse(error.headers.get("Location", "")).hostname
    except socket.gaierror:
        row.update(dns="FAILED", outcome="DNS_ERROR")
    except (TimeoutError, urllib.error.URLError, OSError, ValueError) as error:
        row.update(outcome="TRANSPORT_ERROR", error_type=type(error).__name__)
    row["elapsed_ms"] = round((time.monotonic()-start)*1000)
    return row

def main():
    if "--self-test" in sys.argv:
        assert len({p for p, _, _ in PROBES}) == 9
        assert classify(403, "") == "ACCESS_RESTRICTED"
        assert classify(302, "") == "REDIRECT_NOT_FOLLOWED"
        assert classify(200, "<title>Just a moment...</title>") == "CHALLENGE"
        assert classify(200, "<title>Catalog</title>") == "HTTP_OK_NOT_READER_VERIFIED"
        p = Metadata()
        p.feed('<html lang="pt-BR"><title>Catalog</title></html>')
        assert p.lang == "pt-BR" and p.title == "Catalog"
        print("Self-test OK")
        return
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(probe, PROBES))
    report = {"scope": "public catalog reachability and HTML metadata only; no content download, no access bypass, no chapter or language coverage acceptance", "providers": 9, "results": rows}
    Path("mangaall-expansion-preflight.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    for row in rows:
        print(json.dumps(row, ensure_ascii=True))

if __name__ == "__main__":
    main()
