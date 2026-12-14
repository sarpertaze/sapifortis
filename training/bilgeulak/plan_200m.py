"""Inspect readiness and run one expressly requested stage of the 200M plan."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

from dataset import verify, check_inventory, review
from export import digest
from pilot import OUTPUT, read
from train import EPOCHS
from workers import DATA_WORKERS

BUDGETS = (50_000_000, 100_000_000, 200_000_000)
SFT_ROWS = 100_000


def reviewed(path, kind):
    from collections import Counter
    from hashlib import sha256
    from dataset import read_json, rows
    from review_selection import SPLITS, approved, local_file

    manifest = review(path)
    if manifest.get("scope") == "local_batch":
        from batch_review import validate
        validate(path, kind, manifest)
        return
    binding = manifest.get("selection", {})
    candidate = binding.get("candidate", {})
    if (set(manifest["sha256"]) != {kind} or candidate.get("kind") != kind
            or manifest.get("scope") == "local_pretraining_only" or not binding.get("accepted_sha256")):
        raise ValueError("Expected independent review_selection export")
    audit = local_file(path.parent, "accepted.jsonl")
    selected = local_file(path.parent, kind + ".jsonl")
    for source in manifest["sources"].values():
        name = source["evidence"]
        if source.get("human_reviewed") is not True:
            raise ValueError("Missing human source review")
        if digest(local_file(path.parent, name)) != source.get("rights_sha256"):
            raise ValueError("Missing or changed rights evidence")
        for field, pin in (("upstream_evidence", "upstream_sha256"), ("original_notice", "original_notice_sha256")):
            notice = source.get(field)
            if notice is not None and not notice.startswith("https://"):
                if digest(local_file(path.parent, notice)) != source.get(pin):
                    raise ValueError("Changed source notice")
            elif source.get(pin):
                raise ValueError("Changed source notice")

    counts, used, previous = Counter(), set(), 0
    stream = sha256()
    with selected.open("rb") as data:
        for decision, raw in zip(rows(audit), data, strict=True):
            approved(decision)
            line = decision.get("line")
            if type(line) is not int or line <= previous:
                raise ValueError("Invalid selection order")
            previous = line
            stream.update(raw)
            row = read_json(raw.decode("utf8"))
            if (row.get("human_reviewed") is not True or row.get("reviewed") is not True
                    or row.get("source") not in manifest["sources"] or row.get("split") not in SPLITS[kind]
                    or not row.get("id") or any(row[k] != decision.get(k) for k in ("id", "source"))
                    or decision.get("selected_sha256") != sha256(raw).hexdigest()):
                raise ValueError("Selected row does not match its acceptance")
            counts[row["split"]] += 1
            used.add(row["source"])
    if (set(counts) != SPLITS[kind] or dict(counts) != binding.get("counts")
            or used != set(manifest["sources"]) or stream.hexdigest() != manifest["sha256"][kind]
            or binding["accepted_sha256"] != digest(audit)):
        raise ValueError("Selection record changed")


def run(args):
    if not args.run.isalnum() or args.run.casefold() in {"localdec12","localdec12w8","smoke","headers"}:
        raise ValueError("Use a separate reviewed run")
    if EPOCHS != 3 or DATA_WORKERS != 8:
        raise ValueError("Unexpected SFT or worker configuration")
    reviewed(args.manifest, "corpus")
    if args.sft_manifest:
        reviewed(args.sft_manifest, "sft")
    counts = verify(args.manifest, args.sft_manifest)[1]
    out = OUTPUT / args.run
    capacity = None
    if (out/"inventory.json").exists():
        capacity = check_inventory(args.manifest, out)["tokens"] - 1
    report = dict(run=args.run, reviewed=counts, positions_per_pass=capacity, targets=BUDGETS,
                  workers=DATA_WORKERS, cpu_threads=8, sft_epochs=EPOCHS, target_examples=SFT_ROWS)
    print(json.dumps(report), flush=True)
    if args.stage=="status":
        return
    cmd = [sys.executable, "-B", "-u", str(Path(__file__).with_name("pilot.py")),
           "pretrain" if args.stage.isdigit() else args.stage, "--manifest",str(args.manifest),
           "--run",args.run,"--length","2048","--accum","4","--device","cuda","--cpu-threads","8","--plan-200m"]
    if args.stage != "prepare" and capacity is None:
        raise ValueError("Prepare the reviewed corpus first")
    if args.stage.isdigit():
        target = int(args.stage)
        if capacity < target:
            raise ValueError(f"Insufficient unique positions, short by {target-capacity}")
        stage = BUDGETS.index(target)
        if stage and not (out/f"pretrained-{BUDGETS[stage-1]}.json").exists():
            raise ValueError("Previous milestone missing")
        cmd.extend(["--tokens",str(target)])
    if args.stage in ("attach-sft","sft","evaluate"):
        if not args.sft_manifest or counts.get("sft_train") != SFT_ROWS:
            raise ValueError("Expected 100,000 reviewed SFT training records")
        if read(out/"pretrained-200000000.json")["stage_completed"] != BUDGETS[-1]:
            raise ValueError("Incomplete pretraining")
        cmd.extend(["--sft-manifest",str(args.sft_manifest)])
    if args.stage not in ("prepare","attach-sft"):
        if not args.local_training:
            raise ValueError("Pass --local-training to run this stage")
        cmd.append("--local-training")
    subprocess.run(cmd,check=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage",choices=["status","prepare",*map(str,BUDGETS),"attach-sft","sft","evaluate"],default="status")
    parser.add_argument("--manifest",type=Path,required=True)
    parser.add_argument("--sft-manifest",type=Path)
    parser.add_argument("--run",default="bilgeulak200m")
    parser.add_argument("--local-training",action="store_true")
    run(parser.parse_args())
