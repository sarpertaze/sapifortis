"""Rebuild a candidate pool, preserving the old files and source identities."""
from collections import Counter
from heapq import merge
from pathlib import Path
import json
import shutil
from check_prose import BASE,fingerprint,require
from export import digest,write
from review_selection import fresh,inputs,local_file,read
from reserve_passages import DEST,EVIDENCE
from sample_context import BOOK,detect

RESERVE="dd80a1a9b111e74d6d2ba9317613a904a27db80488ef2605eef64cdc0956e91f"
EXTRA={87353,262729,276313,288091,315482,383938,187800,10026,226513,389494,440106}


def main():
    old=BASE/"english-200m-v2"
    pin,sources=inputs(old,"corpus")
    hold=inputs(old,"holdout")[0]
    scan=read(EVIDENCE/"sample-context.json")
    audit=read(EVIDENCE/"sample-pretrain.json")
    require(pin["sha256"]==scan["corpus_sha256"] and digest(DEST)==RESERVE,"Stale screening")
    skip=EXTRA|{n for ns in scan["lines"].values() for n in ns}|{r["line"] for r in audit["flags"]}
    families={}
    seen=set()
    counts=read(old/"inventory.json")["counts"]
    for file in ("holdout","corpus"):
        with (old/(file+".jsonl")).open("rb") as f:
            for n,line in enumerate(f,1):
                r=json.loads(line)
                if file=="corpus" and n in skip:
                    counts[r["source"]]["train"]-=1
                if r["source"]==BOOK and file=="corpus":
                    families[r["cluster"]]=r["family"]
                seen.add(fingerprint(r["text"]))
                for part in r["text"].split("\n\n"):
                    if len(part)>3200:
                        seen.add(fingerprint(part))
    additions=[]
    with DEST.open("rb") as f:
        for raw in f:
            book,text=json.loads(raw)
            if not 3200<len(text)<=6500 or detect(BOOK,text):
                continue
            key=fingerprint(text)
            if key in seen:
                continue
            seen.add(key)
            row=dict(id="long-"+key.hex(),source=BOOK,language="en",reviewed=False,
                     family=families["book-"+book],cluster="book-"+book,split="train",text=text,
                     path="https://www.gutenberg.org/ebooks/"+book)
            additions.append((fingerprint(row["id"]),(json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode()))
    require(digest(DEST)==RESERVE and len(additions)>1600,"Insufficient unique reserve")
    counts[BOOK]["train"]+=len(additions)
    def retained():
        with (old/"corpus.jsonl").open("rb") as f:
            for n,line in enumerate(f,1):
                if n not in skip:
                    yield fingerprint(json.loads(line)["id"]),line
    with fresh(BASE/"english-200m-v3") as out:
        for info in sources.values():
            for key in ("evidence","original_notice"):
                name=info.get(key)
                if name and not name.startswith("https://") and not (out/name).exists():
                    shutil.copyfile(local_file(old,name),out/name)
        shutil.copyfile(old/"holdout.jsonl",out/"holdout.jsonl")
        require(digest(out/"holdout.jsonl")==hold["sha256"],"Changed holdout")
        prev=b""
        with (out/"corpus.jsonl").open("xb") as f:
            for key,line in merge(retained(),sorted(additions)):
                require(key>prev,"Duplicate or unsorted id")
                f.write(line)
                prev=key
        require(digest(old/"corpus.jsonl")==pin["sha256"],"Changed input")
        write(out/"review.json",dict(sources=sources,human_reviewed=False,sha256=dict(corpus=digest(out/"corpus.jsonl"))))
        write(out/"excluded.json",dict(original=pin,lines=sorted(skip),context=digest(EVIDENCE/"sample-context.json"),
                                        sample=digest(EVIDENCE/"sample-pretrain.json"),precautionary=sorted(EXTRA)))
        write(out/"inventory.json",dict(status="unreviewed_candidates",counts=counts,accepted=0,
              review_sha256=digest(out/"review.json"),holdout_sha256=hold["sha256"],
              original=pin,excluded=digest(out/"excluded.json"),reserve_sha256=RESERVE,
              replacement_count=len(additions),excluded_count=len(skip),generator=digest(Path(__file__)),
              extractor=digest(Path(__file__).with_name("reserve_passages.py"))))
        print(len(skip),len(additions),sum(v["train"] for v in counts.values()))


if __name__=="__main__":
    main()
