"""Collect public bibliographic candidates. No reading source requests or automatic identity approval."""
import json, sys, time, urllib.request, urllib.error, urllib.parse, unicodedata
from pathlib import Path
from collections import Counter
from html import unescape

ROOT=Path(__file__).parent
WORKS=json.loads((ROOT/"mangaall_expansion_corpus.json").read_text(encoding="utf-8"))["works"]
def norm(value):
    return "".join(c for c in unicodedata.normalize("NFKD",value or "").casefold() if c.isalnum())
def candidates(source, data, title):
    out=[]
    for item in data.get("data",[]):
        if source=="mal":
            names=[item.get("title"),item.get("title_english"),item.get("title_japanese")]+[x.get("title") for x in item.get("titles",[])]+item.get("title_synonyms",[])
            row={"id":item["mal_id"],"type":item.get("type"),"year":(item.get("published") or {}).get("from"),"authors":[x.get("name") for x in item.get("authors",[])]}
        else:
            a=item.get("attributes",{})
            names=[a.get("canonicalTitle")]+list((a.get("titles") or {}).values())+(a.get("abbreviatedTitles") or [])
            row={"id":item["id"],"type":a.get("subtype"),"year":a.get("startDate"),"authors":None}
        row["titles"]=list(dict.fromkeys(unescape(n) for n in names if isinstance(n,str) and n))
        row["exact_normalized_title"]=any(norm(n)==norm(title) for n in row["titles"])
        out.append(row)
    return out
def lookup(source, title):
    if source=="mal":
        url="https://api.jikan.moe/v4/manga?"+urllib.parse.urlencode({"q":title,"limit":10,"sfw":"true"})
    else:
        url="https://kitsu.io/api/edge/manga?"+urllib.parse.urlencode({"filter[text]":title,"page[limit]":10})
    req=urllib.request.Request(url,headers={"User-Agent":"TsuzukiBibliographicAudit/1.0","Accept":"application/json, application/vnd.api+json"})
    with urllib.request.urlopen(req,timeout=15) as response:
        if urllib.parse.urlparse(response.url).hostname not in {"api.jikan.moe","kitsu.io"}:
            raise ValueError("unexpected response origin")
        data=json.loads(response.read(2_000_000))
        if not isinstance(data.get("data"),list):
            raise ValueError("invalid data shape")
        return candidates(source,data,title)
def selftest():
    assert len(WORKS)==120 and len({w["id"] for w in WORKS})==120
    assert Counter(w["stratum"] for w in WORKS)==dict.fromkeys(["manga","manhwa","manhua","international_webcomic"],30)
    c=candidates("mal",{"data":[{"mal_id":1,"title":"Example","type":"Manga"}]},"example")
    assert c[0]["exact_normalized_title"] and c[0]["id"]==1
    assert candidates("kitsu",{"data":[]},"example")==[]
    print("Self-test OK")
if __name__=="__main__":
    selftest()
    source=sys.argv[1]
    if source=="--self-test": sys.exit(0)
    assert source in ("mal","kitsu")
    rows=[]; blocked=False; failures=0
    for work in WORKS:
        row={**work,"identity_status":"UNVERIFIED"}
        if blocked:
            row["outcome"]="NOT_ATTEMPTED_AFTER_RESTRICTION_OR_FAILURES"
        else:
            try:
                row["candidates"]=lookup(source,work["title"])
                row["outcome"]="CANDIDATES" if row["candidates"] else "NO_RESULTS"
                failures=0
            except urllib.error.HTTPError as e:
                row.update(outcome="HTTP_ERROR",http_status=e.code)
                failures+=1
                if e.code in (401,403,429,451) or failures>=3: blocked=True
            except (OSError,ValueError,KeyError,TypeError) as e:
                row.update(outcome="TRANSPORT_OR_SCHEMA_ERROR",error_type=type(e).__name__)
                failures+=1
                if failures>=3: blocked=True
            time.sleep(2.5)
        rows.append(row)
        print(work["id"],row["outcome"],len(row.get("candidates",[])),flush=True)
        Path("bibliography-"+source+".json").write_text(json.dumps({"source":source,"scope":"public metadata candidates only","results":rows},ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(dict(Counter(r["outcome"] for r in rows))))
