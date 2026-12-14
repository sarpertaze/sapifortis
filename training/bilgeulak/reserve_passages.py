"""Recover previously omitted complete English paragraphs from dated training books."""
import csv
import gzip
import json
import re
import unicodedata
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from book_candidates import DATA,SOURCE,PIN,ENGLISH,EXCLUDE,key,digest
from review_triage import PATTERNS

DEST=DATA/"reserve-passages.jsonl"
EVIDENCE=DATA.parents[1]/"evidence/local/bilgeulak-v1/training"


def extract(text):
    result=[]
    for raw in text.replace("\r","").split("\n\n"):
        if not (64<=len(raw)<96 or 3200<len(raw)<=9000):
            continue
        s=" ".join(raw.split())
        if not (64<=len(s)<96 or len(s)>3200):
            continue
        if not re.match(r'^[“"‘\x27]?[A-Z]',s) or not re.search(r'[.!?][”"’\x27]?$',s):
            continue
        if s.isupper() or len(ENGLISH.findall(s))<2 or len(s.split())<10 or EXCLUDE.search(s):
            continue
        if re.search(r"\d{3}|\*{2}|_{2}|\.{4}|[A-Z]{4,}",s) or sum(c.isascii() for c in s)<.95*len(s):
            continue
        if not any(p.search(unicodedata.normalize("NFKC",s)) for p in PATTERNS.values()):
            result.append(s)
    return result


def main():
    path=SOURCE/"source.json.gz"
    if digest(path)!=PIN:
        raise ValueError("Archive changed")
    with (EVIDENCE/"book-review/date-candidates.csv").open(encoding="utf-8-sig") as f:
        wanted={r["book_id"] for r in csv.DictReader(f)}
    queue=deque()
    with gzip.open(path,"rb") as f,ProcessPoolExecutor(max_workers=8) as pool,DEST.open("xb") as out:
        def save():
            book,future=queue.popleft()
            for text in future.result():
                out.write((json.dumps([book,text],ensure_ascii=False)+"\n").encode())
        for line in f:
            obj=json.loads(line)
            n=str(obj["id"])
            if n not in wanted:
                continue
            if obj["metadata"]["language"]!="en" or obj["metadata"]["license"]!="Public Domain":
                raise ValueError("Unexpected archive metadata")
            queue.append((n,pool.submit(extract,obj["text"])))
            if len(queue)>=16:
                save()
        while queue:
            save()
    print(DEST.stat().st_size,digest(DEST))


if __name__=="__main__":
    main()
