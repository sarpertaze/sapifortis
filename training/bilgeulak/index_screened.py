"""Group v2 for review. A matching historic row is reported only, never approved here."""
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT/".cache/bilgeulak-data"
E = ROOT/"evidence/local/bilgeulak-v1/training"
POOL = DATA/"english-200m-v2"
R = E/"book-review"


def main():
    with (R/"date-candidates.csv").open(encoding="utf-8-sig") as stream:
        metadata = {"book-"+r["book_id"]:r for r in csv.DictReader(stream)}
    with (DATA/"book-review-dec12/priority.csv").open(encoding="utf-8-sig") as stream:
        if any("book-"+r["book_id"] in metadata for r in csv.DictReader(stream)):
            raise ValueError("Priority work included")
    previous={}
    with (DATA/"review-dec12/snapshot-1840-corpus/rows.jsonl").open("rb") as stream:
        for raw in stream:
            if b'"accepted":true' in raw:
                row=json.loads(raw)
                if row["accepted"] is True:
                    previous[row["id"]]=row["sha256"]
    unchanged=[]
    groups=defaultdict(list)
    short=defaultdict(int)
    hashes={}
    corpus=sha256()
    with (POOL/"corpus.jsonl").open("rb") as stream:
        for n,raw in enumerate(stream,1):
            corpus.update(raw)
            row=json.loads(raw)
            if row["id"] in previous and sha256(raw.rstrip(b"\r\n")).hexdigest()==previous[row["id"]]:
                unchanged.append(n)
            if row["split"]!="train" or row["reviewed"] is not False:
                raise ValueError("Unexpected split or decision")
            k=row["source"]
            if k=="books-v1/pg-filtered":
                k=row["cluster"]
                if k not in metadata or row["path"]!=metadata[k]["link"]:
                    raise ValueError("Unexpected book")
            groups[k].append(n)
            short[k]+=int(row["id"].startswith("short-"))
            if k not in hashes:
                hashes[k]=sha256()
            hashes[k].update(raw)
    if not metadata.keys()<=groups.keys() or corpus.hexdigest()!=json.loads((POOL/"review.json").read_bytes())["sha256"]["corpus"]:
        raise ValueError("Pool binding changed")
    with (R/"v2-groups.csv").open("x",encoding="utf-8-sig",newline="") as f:
        writer=csv.writer(f)
        writer.writerow(["Kaynak","Başlık","Kayıt","Yeni kısa pasaj","İlk satır","Orta satır","Son satır","Bağlantı","SHA256"])
        for k,lines in sorted(groups.items(),key=lambda x:-len(x[1])):
            item=metadata.get(k,{})
            writer.writerow([k,item.get("title"),len(lines),short[k],lines[0],lines[len(lines)//2],lines[-1],item.get("link"),hashes[k].hexdigest()])
    report=dict(corpus_sha256=corpus.hexdigest(),groups=len(groups),books=len(metadata),
                original_row_matches=unchanged,short_records=sum(short.values()),excluded_priority=13,
                approved_here=0)
    print(json.dumps(report))


if __name__=="__main__":
    main()
