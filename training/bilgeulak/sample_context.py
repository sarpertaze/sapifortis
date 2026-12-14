"""Locate possible context loss across all pretraining sources. No decisions."""
from collections import Counter, defaultdict
import json
import re
from hashlib import sha256
from sample_review import BASE, DEST, POOLS, read

EVIDENCE=BASE.parent.parent/"evidence/local/bilgeulak-v1/training"
BOOK="books-v1/pg-filtered"
PATTERNS={
    "catalogue":r"_[A-Z][A-Z ,!.'’?-]{3,}_\.?\s+By\s+[A-Z]",
    "index":r"(?:^|\n)[A-Z][A-Z '-]{2,}, [A-Z][A-Z '-]{2,}, [a-z]",
    "visual":r"(?i)\b(?:(?:this|following|preceding|above|below) (?:table|illustration|figure|diagram|chart)|(?:fig(?:ure)?\.?|table) \d+|table is shown)\b",
    "example":r"(?i)\b(?:this|following|preceding|above|below) (?:code|(?:\w+ ){0,2}example|snippet|sample code)\b"
}
RULES={k:re.compile(v) for k,v in PATTERNS.items()}


def detect(source,text):
    keys=("catalogue","index") if source==BOOK else ("visual","example")
    return [k for k in keys if RULES[k].search(text)]


def scan():
    meta=read(DEST/"inventory.json")
    expected=meta["bindings"]["corpus"]["sha256"]
    sources=meta["categories"]["pretrain"]["strata"]
    counts=Counter()
    flags=defaultdict(list)
    seen=sha256()
    with (BASE/POOLS["corpus"]/"corpus.jsonl").open("rb") as f:
        for n,line in enumerate(f,1):
            seen.update(line)
            row=json.loads(line)
            key=row["source"]
            counts[key]+=1
            for rule in detect(key,row["text"]):
                flags[rule].append(n)
    if seen.hexdigest()!=expected or counts!={k:v["population"] for k,v in sources.items()}:
        raise ValueError("Input mismatch")
    return dict(corpus_sha256=expected,checked=counts,patterns=PATTERNS,lines=flags,
                distinct=len({n for ns in flags.values() for n in ns}))


if __name__=="__main__":
    obj=scan()
    dest=EVIDENCE/"sample-context.json"
    with dest.open("x",encoding="utf8") as out:
        json.dump(obj,out,ensure_ascii=False)
    print(sum(obj["checked"].values()),obj["distinct"],{k:len(v) for k,v in obj["lines"].items()})
