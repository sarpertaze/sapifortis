"""Exact-file local batch consent. Preserve candidate bytes and individual decisions."""
from collections import Counter
from contextlib import closing
from hashlib import sha256
from itertools import zip_longest
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory

from dataset import read_json, review
from export import digest, write
from model import compact
from review_selection import (approved, candidate_rows, decisions_in, fresh, inputs,
                              local_file, read, source_record)
from source_groups import BASE, E

# A newly created manifest, changed pool or a new version is never automatically authorized.
DECISION = E / "human-batch-v4-v5.json"
PIN = "3ec992c44386e40b5e8b347b07a61f9507aa37688c16bd5e806ff04ccdccbaf8"
SNAPSHOT = BASE / "review-dec12/verified-groups-v4-v5"
DEST = BASE / "batch-v4-v5"


def require(ok):
    if not ok:
        raise ValueError("Batch approval, selection or evidence mismatch")


def pinned(path, pin):
    data = path.read_bytes()
    require(sha256(data).hexdigest() == pin)
    return read_json(data.decode("utf8"))


def snapshot(kind):
    require(kind in ("corpus", "sft"))
    decision = pinned(DECISION, PIN)
    ref = decision["records"][kind]
    receipt = pinned(E/"human-source-receipt-v4-v5.json", decision["source_receipt_sha256"])
    sheet = pinned(SNAPSHOT/"receipt.json", decision["snapshot_sha256"])[kind]
    require(receipt["source_snapshot_sha256"] == decision["snapshot_sha256"])
    require(ref["binding"] == sheet["binding"] == receipt["inputs"][kind]["binding"])
    require(sheet["excluded"] == 0 and sheet["total"] == sum(ref["counts"].values()))
    require(sheet["source_forms_accepted"] == len(ref["sources"]))
    evidence = receipt["evidence"]
    for name, pin in evidence.items():
        require(digest(E/name) == pin)
    scan = pinned(E/"privacy-v4.json", evidence["privacy-v4.json"])["inputs"][kind]
    require(scan["sha256"] == ref["binding"]["sha256"] and scan["count"] == sheet["total"]
            and scan["flagged_count"] == 0 and scan["hits"] == {})
    forms = SNAPSHOT/kind
    for name, pin in sheet["files"].items():
        file = forms/name if name in ("sources.json","rows.jsonl") else local_file(forms,name)
        require(not file.is_symlink() and digest(file) == pin)
    src = read(forms/"sources.json")
    require(src["binding"] == ref["binding"] and sorted(src["sources"]) == ref["sources"])
    # Fail on a later rejection, missing decision, or any other change to the snapshot.
    key = sha256(compact(ref["binding"]).encode()).hexdigest()
    with closing(sqlite3.connect((SNAPSHOT.parent/"decisions.sqlite3").as_uri()+"?mode=ro",uri=True)) as conn:
        conn.execute("BEGIN")
        live = {}
        for name, data, proof in conn.execute("SELECT source,data,proof FROM source_review WHERE pool=?",(key,)):
            item = read_json(data)
            approved(item,True)
            require(sha256(proof.encode()).hexdigest() == item["rights_sha256"])
            live[name] = item
        require(live == src["sources"])
        rows = {}
        for n,data in conn.execute("SELECT line,data FROM decision WHERE pool=?",(key,)):
            item = read_json(data)
            approved(item)
            require(item["line"] == n)
            rows[n] = item
        require(len(rows) == sheet["accepted"])
    return ref, sheet, src["sources"], rows


def check_membership(folder, kind, forms, individual, ref):
    counts = Counter()
    stored = {}
    stream = zip_longest(candidate_rows(folder,kind), decisions_in(forms/"rows.jsonl"))
    for pair, form in stream:
        require(pair is not None and form is not None)
        identity, row = pair
        require(all(form.get(k)==v for k,v in identity.items()))
        require(row["source"] in ref["sources"] and row["split"] in ref["counts"])
        if form.get("reviewer") or form.get("accepted") is not False:
            approved(form)
            stored[identity["line"]] = form
        else:
            require(not form.get("reviewed_on") and form.get("no_personal_data") is False
                    and not form.get("screened_out"))
        counts[row["split"]] += 1
    require(stored == individual and dict(counts) == ref["counts"])


def build_manifest(kind, stage, create=False):
    ref, sheet, sources, individual = snapshot(kind)
    folder = BASE/ref["folder"]
    binding, originals = inputs(folder,kind)
    require(binding == ref["binding"] and sorted(originals)==ref["sources"])
    forms = SNAPSHOT/kind
    if create:
        check_membership(folder,kind,forms,individual,ref)
        shutil.copyfile(folder/(kind+".jsonl"),stage/(kind+".jsonl"))
        shutil.copyfile(forms/"rows.jsonl",stage/"individual-decisions.jsonl")
        shutil.copyfile(DECISION,stage/"batch.json")
    records = {}
    for i,name in enumerate(ref["sources"],1):
        records[name] = source_record(folder,forms,stage,originals[name],sources[name],i)
    return dict(scope="local_batch",review_method="human_batch",sources=records,
                sha256={kind:binding["sha256"]},
                selection=dict(candidate=binding,batch_sha256=PIN,counts=ref["counts"],
                               individual_sha256=sheet["files"]["rows.jsonl"],
                               individual={str(n):sha256(compact(v).encode()).hexdigest() for n,v in individual.items()}))


def validate(path, kind, manifest):
    # Rebuild source evidence and compare the entire manifest, including splits.
    # The selected and original JSONL are byte-identical, so the pinned file digest
    # binds every ID, line number, field, target and source without relabeling rows.
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        expected = build_manifest(kind,root)
        require(manifest == expected)
        for file in root.iterdir():
            require(digest(local_file(path.parent,file.name)) == digest(file))
    for name,pin in (("batch.json",PIN),
                     ("individual-decisions.jsonl",expected["selection"]["individual_sha256"]),
                     (kind+".jsonl",expected["sha256"][kind])):
        require(digest(local_file(path.parent,name)) == pin)


def export_batch(destination):
    with fresh(destination) as root:
        for kind in ("sft","corpus"):
            stage = root/kind
            stage.mkdir()
            manifest = build_manifest(kind, stage, create=True)
            path = stage/"review.json"
            write(path,manifest)
            validate(path,kind,review(path))
            print(kind,manifest["selection"]["counts"],flush=True)


if __name__=="__main__":
    export_batch(DEST)
