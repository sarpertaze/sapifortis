"""Merge existing sorted candidate streams. Keep approvals and holdouts separate."""
from collections import Counter, defaultdict
from heapq import merge
from pathlib import Path
import json
import shutil

from check_prose import BASE, fingerprint
from export import digest, write
from review_selection import fresh, inputs, local_file, read


def main():
    prev = BASE/"english-200m-v1"
    short = BASE/"book-short-dec12"
    pools = BASE/"book-review-dec12"
    inventory = read(pools/"inventory.json")
    subset = BASE/"english-200m-v1-screened"
    selection = read(subset/"selection.json")
    sources = inputs(prev,"corpus")[1]
    extra = inputs(short,"corpus")[1]["books-short"]
    if extra!=sources["books-v1/pg-filtered"] or selection["corpus"]["remaining_sha256"]!=inventory["input_sha256"]:
        raise ValueError("Changed source")
    evidence = BASE.parents[1]/"evidence/local/bilgeulak-v1/training/book-review"
    import csv
    with (evidence/"date-candidates.csv").open(encoding="utf-8-sig") as stream:
        allowed={"book-"+r["book_id"] for r in csv.DictReader(stream)}
    counts=defaultdict(Counter)
    def entries(path,sha):
        if digest(path)!=sha:
            raise ValueError("Candidate changed")
        with path.open("rb") as stream:
            for line in stream:
                r=json.loads(line)
                if r["source"]=="books-short":
                    r["source"]="books-v1/pg-filtered"
                    line=(json.dumps(r,ensure_ascii=False,separators=(",",":"))+"\n").encode()
                if r["source"]=="books-v1/pg-filtered" and r["cluster"] not in allowed:
                    raise ValueError("Unexpected book")
                if r["source"] not in sources or r["reviewed"] is not False or r["split"]!="train":
                    raise ValueError("Invalid entry")
                counts[r["source"]]["train"]+=1
                yield fingerprint(r["id"]),line
    with fresh(BASE/"english-200m-v2") as out:
        for info in sources.values():
            for field in ("evidence","original_notice"):
                item=info.get(field)
                if item and not item.startswith("https://") and not (out/item).exists():
                    shutil.copyfile(local_file(prev,item),out/item)
        streams=[entries(pools/(n+".jsonl"),inventory["files"][n]["sha256"]) for n in ("date-candidates","non-books")]
        additions=sorted(entries(short/"corpus.jsonl",read(short/"review.json")["sha256"]["corpus"]))
        previous=b""
        with (out/"corpus.jsonl").open("xb") as dest:
            for key,line in merge(*streams,additions):
                if key<=previous:
                    raise ValueError("Unsorted or duplicate ID")
                previous=key
                dest.write(line)
        shutil.copyfile(subset/"holdout.jsonl",out/"holdout.jsonl")
        if digest(out/"holdout.jsonl")!=selection["holdout"]["remaining_sha256"]:
            raise ValueError("Holdout changed")
        with (out/"holdout.jsonl").open("rb") as held:
            for line in held:
                counts[json.loads(line)["source"]]["holdout"]+=1
        write(out/"review.json",dict(sources=sources,human_reviewed=False,sha256=dict(corpus=digest(out/"corpus.jsonl"))))
        write(out/"inventory.json",dict(status="unreviewed_candidates",counts=counts,accepted=0,
              review_sha256=digest(out/"review.json"),holdout_sha256=digest(out/"holdout.jsonl"),
              book_selection=digest(evidence/"date-candidates.csv"),added=digest(short/"inventory.json"),
              pools=digest(pools/"inventory.json"),generator=digest(Path(__file__))))
        print(sum(c["train"] for c in counts.values()),len(additions),flush=True)


if __name__=="__main__":
    main()
