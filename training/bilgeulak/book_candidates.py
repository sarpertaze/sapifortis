"""Build English public-domain-labelled book candidates, never approve them."""
from concurrent.futures import ProcessPoolExecutor
from collections import deque,Counter
from hashlib import sha256
from pathlib import Path
import gzip,json,re,unicodedata,sys

ROOT=Path(__file__).resolve().parents[2]
DATA=ROOT/".cache/bilgeulak-data"
SOURCE=DATA/"upstream/pg-filtered"
PIN="f7e3716e1e2be607a044920ffec69d1395598cca178d4ccbbd343f206b31effb"
REV="3cdf6879c807f4e4e063f2ceb23bc268d8c29ab7"
URL="https://huggingface.co/datasets/common-pile/project_gutenberg_filtered/blob/"+REV+"/project_gutenberg-dolma-0000.json.gz"
EXCLUDE=re.compile(r"gutenberg|copyright|transcrib|proofread|electronic edition|all rights reserved|scanned by|digital library|project gutenberg|permission to|@|https?://|www\.|[<>|\\{}\x00-\x08]|\d{5}|(?:\d[ ()/.-]*){7,}|\b(?:phone|address|e-mail|password|social security|ammunition|firearm|rifle|explosive|weapon|military|pistol|bomb|artillery|gunpowder|poison|surgery|sexual|nude|pornograph\w*)\b",re.I)
ENGLISH=re.compile(r"\b(?:the|and|she|he|they|of|but|there|for|with|this|that|was|were|is|are|have|has|had|his|her|from|would|could|upon|you)\b",re.I)


def key(text):
    return sha256(" ".join(unicodedata.normalize("NFKC", text).casefold().split()).encode()).hexdigest()


def digest(path):
    with path.open("rb") as f:
        return __import__("hashlib").file_digest(f,"sha256").hexdigest()


def extract(line):
    row=json.loads(line)
    m=row["metadata"]
    if m.get("language")!="en" or m.get("license")!="Public Domain":
        return
    book=str(row["id"])
    if not book.isdigit() or not m.get("title") or not m.get("url","").startswith("https://www.gutenberg.org/ebooks/"+book+"."):
        return
    title=" ".join(m["title"].split())
    if EXCLUDE.search(title) or re.search(r"\b(?:register|directory|addresses|genealogy|roster|manual of|almanac|military|warfare)\b",title,re.I):
        return
    family="pg-"+key(re.split(r"[:;]|,? vol(?:ume)?\.? ",title.lower())[0])[:24]
    parts=[]
    for segment in row["text"].replace("\r","").split("\n\n"):
        if not 96<=len(segment)<=3200:
            continue
        part=" ".join(segment.split())
        if len(part)<96 or not part.endswith((".","!","?",'"',"”","’")) or part.isupper():
            continue
        if not ENGLISH.search(part) or EXCLUDE.search(part):
            continue
        if not part.isascii() and sum(c.isascii() for c in part)<.93*len(part):
            continue
        parts.append((bytes.fromhex(key(part)),part))
    return book,family,parts


def books(path):
    with gzip.open(path,"rb") as f, ProcessPoolExecutor(max_workers=8) as pool:
        pending=deque()
        for line in f:
            if len(line)>16_000_000:
                continue
            pending.append(pool.submit(extract,line))
            if len(pending)>=16:
                yield pending.popleft().result()
        for task in pending:
            yield task.result()


def build(name):
    if not re.fullmatch(r"[a-z0-9-]+",name):
        raise ValueError("Invalid candidate directory")
    path=SOURCE/"source.json.gz"
    if digest(path)!=PIN:
        raise ValueError("Changed source")
    out=DATA/name
    out.mkdir(exist_ok=False)
    seen=set()
    counts=Counter()
    with (out/"corpus.jsonl").open("xb") as train,(out/"holdout.jsonl").open("xb") as valid:
        for doc in books(path):
            if not doc:
                continue
            book,family,parts=doc
            split="holdout" if int(family[-8:],16)%50==0 else "train"
            chunk=""
            for h,p in parts+[(None,None)]:
                if h in seen:
                    counts["duplicates"]+=1
                    continue
                if chunk and (not p or len(chunk)+len(p)>3500):
                    if len(chunk)>=150:
                        obj=dict(id="pg-"+key(chunk),source="pg-filtered",language="en",reviewed=False,
                                 family=family,cluster="book-"+book,split=split,text=chunk,
                                 path="https://www.gutenberg.org/ebooks/"+book)
                        (train if split=="train" else valid).write((json.dumps(obj,ensure_ascii=False,separators=(",",":"))+"\n").encode())
                        counts[split]+=1
                        counts[split+"_bytes"]+=len(chunk.encode())
                    chunk=""
                if p:
                    seen.add(h)
                    chunk=(chunk+"\n\n"+p).strip()
            counts["books_examined"]+=1
            if counts["books_examined"]%500==0:
                print(dict(counts),flush=True)
    if not counts["train"] or not counts["holdout"] or digest(path)!=PIN:
        raise ValueError("Incomplete source")
    (out/"notice.md").write_bytes((SOURCE/"README.md").read_bytes())
    source=dict(source=URL,revision=REV,archive_sha256=PIN,license="Public Domain per document metadata, jurisdiction review pending",
                evidence="notice.md",reviewer="",training=False,distribution=False,commercial=False,no_personal_data=False)
    manifest=dict(sources={"pg-filtered":source},sha256=dict(corpus=digest(out/"corpus.jsonl")),human_reviewed=False)
    (out/"review.json").write_text(json.dumps(manifest,indent=2),encoding="utf8")
    inv=dict(counts={"pg-filtered":counts},status="unreviewed_candidates",review_sha256=digest(out/"review.json"),
             holdout_sha256=digest(out/"holdout.jsonl"),generator=digest(Path(__file__)))
    (out/"inventory.json").write_text(json.dumps(inv,indent=2),encoding="utf8")
    print(inv)


if __name__=="__main__":
    build(sys.argv[1])
