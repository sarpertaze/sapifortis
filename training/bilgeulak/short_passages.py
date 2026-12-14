"""Recover consecutive short paragraphs from the same dated English works. Candidates only."""
from collections import Counter,deque
from concurrent.futures import ProcessPoolExecutor
import csv
import gzip
from itertools import batched
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unicodedata

from book_candidates import DATA,SOURCE,EXCLUDE,ENGLISH,PIN,REV,URL,key,digest
from review_triage import PATTERNS

E = DATA.parents[1]/"evidence/local/bilgeulak-v1/training"
POOL = DATA/"english-200m-v1"
OUT = DATA/"book-short-dec12"


def fragments(raw):
    parts=[]
    groups=[]
    for paragraph in raw.replace("\r","").split("\n\n")+[""]:
        text=" ".join(paragraph.split())
        use=(20<=len(text)<96 and len(text.split())>=4 and not text.isupper()
             and text.endswith((".","!","?",'"',"”","’")) and re.search(r"[.!?][\"'”’]?$",text)
             and not EXCLUDE.search(text) and not re.search(r"\d{3}|\*{2}|_{2}|\.{4}",text)
             and sum(c.isascii() for c in text)>=.90*len(text))
        if not use or len(parts)==20:
            if len(parts)>=2:
                chunk="\n\n".join(parts)
                if (len(chunk)>=100 and len(ENGLISH.findall(chunk))>=2 and
                        not any(p.search(unicodedata.normalize("NFKC",chunk)) for p in PATTERNS.values())):
                    groups.append(parts)
            parts=[]
        if use:
            parts.append(text)
    return groups


def generate(wanted):
    pending=deque()
    with gzip.open(SOURCE/"source.json.gz","rb") as stream, ProcessPoolExecutor(max_workers=8) as pool:
        for line in stream:
            row=json.loads(line)
            n=str(row["id"])
            if n not in wanted:
                continue
            meta=row["metadata"]
            if meta["language"]!="en" or meta["license"]!="Public Domain":
                raise ValueError("Changed catalog label")
            pending.append((n,pool.submit(fragments,row["text"])))
            if len(pending)>=16:
                n,task=pending.popleft()
                yield n,task.result()
        for n,task in pending:
            yield n,task.result()


def main():
    from dataset import vocabulary_sample, rows
    from model import FULL
    from train import tokenizer_for
    if OUT.exists() or digest(SOURCE/"source.json.gz")!=PIN:
        raise ValueError("Existing destination or changed book file")
    if digest(POOL/"corpus.jsonl")!=json.loads((E/"source-capacity-dec12.json").read_bytes())["vocabulary_source"]:
        raise ValueError("Different vocabulary source")
    wanted={row["book_id"] for row in csv.DictReader((E/"book-review/date-candidates.csv").open(encoding="utf-8-sig"))}
    families={}
    seen=set()
    texts=set()
    for path in (POOL/"holdout.jsonl", DATA/"english-v1/holdout.jsonl", DATA/"sft-v4/sft.jsonl",POOL/"corpus.jsonl"):
        for row in rows(path):
            if path==POOL/"corpus.jsonl" and row["source"]=="books-v1/pg-filtered":
                n=row["cluster"][5:]
                if n in wanted:
                    families[n]=row["family"]
            elif row["split"]!="train" and row["cluster"].removeprefix("book-") in wanted:
                raise ValueError("Holdout book")
            texts.add(bytes.fromhex(key(row["text"])))
            for part in row["text"].split("\n\n"):
                if len(part)<96:
                    seen.add(bytes.fromhex(key(part)))
    if set(families)!=wanted:
        raise ValueError("Book outside training split")
    print("Checked original splits",len(families),flush=True)
    with TemporaryDirectory(dir=DATA) as temp:
        stage=Path(temp)/"short"
        stage.mkdir()
        path=stage/"corpus.jsonl"
        count=Counter()
        with path.open("xb") as output:
            for n,groups in generate(wanted):
                for parts in groups:
                    hashes={bytes.fromhex(key(s)) for s in parts}
                    chunk="\n\n".join(parts)
                    h=bytes.fromhex(key(chunk))
                    if h in texts or hashes & seen or len(hashes)!=len(parts):
                        continue
                    texts.add(h)
                    seen.update(hashes)
                    row=dict(id="short-"+h.hex(),source="books-short",language="en",reviewed=False,
                             family=families[n],cluster="book-"+n,split="train",text=chunk,
                             path="https://www.gutenberg.org/ebooks/"+n)
                    output.write((json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode())
                    count[n]+=1
        tok=tokenizer_for(vocabulary_sample(r["text"] for r in rows(POOL/"corpus.jsonl")),FULL.vocab)
        lengths=Counter()
        for batch in batched(rows(path),256):
            strings=[r["text"] for r in batch]
            encoded=tok.encode_batch_fast(strings)
            if tok.decode_batch([e.ids for e in encoded])!=strings:
                raise ValueError("Roundtrip failed")
            for row,e in zip(batch,encoded,strict=True):
                lengths[row["cluster"][5:]]+=len(e)+2
        original=json.loads((POOL/"review.json").read_bytes())["sources"]["books-v1/pg-filtered"]
        (stage/original["evidence"]).write_bytes((POOL/original["evidence"]).read_bytes())
        review=dict(sources={"books-short":original},human_reviewed=False,sha256=dict(corpus=digest(path)))
        (stage/"review.json").write_text(json.dumps(review,indent=2),encoding="utf8")
        inv=dict(status="unreviewed_candidates",counts={"books-short":count.total()},books=len(count),
                 review_sha256=digest(stage/"review.json"),candidate_sha256=digest(path),generator=digest(Path(__file__)),
                 input_books=digest(E/"book-review/date-candidates.csv"),tokens=lengths.total(),tokens_by_id=lengths,
                 rows_by_id=count)
        (stage/"inventory.json").write_text(json.dumps(inv,indent=2),encoding="utf8")
        print(count.total(),len(count),lengths.total())
        stage.rename(OUT)


if __name__=="__main__":
    main()
