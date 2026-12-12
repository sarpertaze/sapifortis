"""Materialize disjoint candidate pools and a work-level review queue, without approving anything."""
import csv
from collections import Counter
from contextlib import ExitStack
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT/".cache/bilgeulak-data"
E = ROOT/"evidence/local/bilgeulak-v1/training"
REV = E/"book-review"


def main():
    target = DATA/"book-review-dec12"
    if target.exists():
        raise FileExistsError(target)
    cap=json.loads((E/"source-capacity-dec12.json").read_bytes())
    summary=json.loads((REV/"summary.json").read_bytes())
    groups={}
    queue=[]
    for name in ("date-candidates","needs-review"):
        with (REV/(name+".csv")).open(encoding="utf-8-sig",newline="") as f:
            for row in csv.DictReader(f):
                key="book-"+row["book_id"]
                if key in groups or int(row["tokens"])!=cap["tokens"][key]:
                    raise ValueError("Invalid membership")
                groups[key]=name
                if name=="needs-review" and "later_death" not in row["reason"]:
                    queue.append(row)
    parts=("date-candidates","needs-review","non-books")
    fingerprints={k:sha256() for k in parts}
    tokens=Counter()
    for k,n in cap["tokens"].items():
        tokens[groups[k] if k.startswith("book-") else "non-books"]+=n
    with TemporaryDirectory(dir=DATA) as tmp:
        ready=Path(tmp)/"pools"
        ready.mkdir()
        counts=Counter()
        source=sha256()
        with ExitStack() as stack:
            outputs={k:stack.enter_context((ready/(k+".jsonl")).open("xb")) for k in parts}
            with (DATA/"english-200m-v1-screened/corpus.jsonl").open("rb") as src:
                for raw in src:
                    source.update(raw)
                    record=json.loads(raw)
                    key=record["cluster"] if record["source"]=="books-v1/pg-filtered" else record["source"]
                    group=groups[key] if key.startswith("book-") else "non-books"
                    outputs[group].write(raw)
                    fingerprints[group].update(raw)
                    counts[key]+=1
        if counts!=cap["rows"] or not source.hexdigest()==summary["corpus_sha256"]==cap["corpus_sha256"]:
            raise ValueError("Wrong source")
        for k in parts:
            with (ready/(k+".jsonl")).open("rb") as stream:
                if __import__("hashlib").file_digest(stream,"sha256").digest()!=fingerprints[k].digest():
                    raise ValueError("Readback failed")
        gap=max(0,200_000_001-tokens["date-candidates"]-tokens["non-books"])
        potential=0
        with (ready/"priority.csv").open("x",encoding="utf-8-sig",newline="") as f:
            writer=csv.DictWriter(f,fieldnames=list(queue[0])+["cumulative_if_eligible"])
            writer.writeheader()
            for index,row in enumerate(sorted(queue,key=lambda r:-int(r["tokens"])),1):
                potential+=int(row["tokens"])
                writer.writerow(dict(row,cumulative_if_eligible=potential))
                if potential>=gap:
                    break
        result=dict(state="unreviewed_candidates",input_sha256=source.hexdigest(),
                    files={k:dict(rows=sum(v for key,v in counts.items() if groups.get(key,"non-books")==k),
                                  tokens=tokens[k],sha256=fingerprints[k].hexdigest()) for k in parts},
                    conditional_shortfall=gap,priority_works=index,conditional_extra_tokens=potential)
        (ready/"inventory.json").write_text(json.dumps(result,indent=2),encoding="utf8")
        ready.rename(target)
        print(json.dumps(result))


if __name__=="__main__":
    main()
