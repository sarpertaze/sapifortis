"""Build a separate local-only augmentation of the reviewed English training split."""
import json
from collections import Counter
from pathlib import Path
import subprocess

from tokenizers import Tokenizer

from epoch_assessment import ROOT, digest, fixtures, read, store, words
from model import FULL, compact
from plan_200m import reviewed
from privacy_audit import fields, inspect
from train import encode_example

SOURCE = ROOT / ".cache/bilgeulak-training/bilgeulak200m"
OUT = SOURCE.with_name("bilgeulak200m-correction1")
SOURCE_REVIEW = ROOT / ".cache/bilgeulak-data/batch-v4-v5/sft/review.json"
GENERATOR = Path(__file__).with_name("correction_data.py")
COUNTS = Counter(group=5000, unsupported=3500, clarify=2000, help_answer=3000, bookmarks=1500,
                 close_mute=2000, settings_help=1000, replay=2000)


def source_key(row):
    return (row["text"], compact(row["target"]), compact(row.get("context")))


def audit(rows):
    if Counter(r["category"] for r in rows) != COUNTS:
        raise ValueError("Unexpected correction mix")
    fixture, pins = fixtures(SOURCE)
    frozen = ROOT / "evidence/local/bilgeulak-v1/training/epoch1-dev.json"
    if pins != read(frozen)["pins"]:
        raise ValueError("Development binding changed")
    inv = read(SOURCE/"sft/inventory.json")
    if digest(SOURCE_REVIEW) != inv["manifest"]:
        raise ValueError("SFT source review changed")
    reviewed(SOURCE_REVIEW, "sft")
    for name, sha in inv["files"].items():
        if digest(SOURCE/"sft"/name) != sha:
            raise ValueError("SFT split changed")
    base = read(SOURCE/"sft/train.json")
    train = {source_key(r) for r in base}
    inputs = {words(r["text"]) for r in base}
    help_pairs = {source_key(r)[1:] for r in base if r["target"]["kind"] == "help_answer"}
    # Use the evaluation prompts for collision checks only. Never supply them to the generator.
    reserved = {words(r["text"]) for r in fixture}
    for name in ("valid.json", "test.json"):
        reserved.update(words(r["text"]) for r in read(SOURCE/"sft"/name))
    token_file = SOURCE/"tokenizer.json"
    tokenizer = Tokenizer.from_file(str(token_file))
    unique = set()
    sizes = []
    targets = []
    for i, row in enumerate(rows, 1):
        if set(row) - {"text", "target", "context", "category"}:
            raise ValueError(f"Unexpected record fields at {i}")
        key = words(row["text"])
        if not key or key in reserved or key in unique:
            raise ValueError(f"Duplicate or reserved text at {i}, {row['category']}")
        unique.add(key)
        if row["category"] == "replay":
            if source_key(row) not in train:
                raise ValueError(f"Unverified replay at {i}")
        elif key in inputs:
            raise ValueError(f"Unexpected replay at {i}")
        if row["target"]["kind"] == "help_answer" and source_key(row)[1:] not in help_pairs:
            raise ValueError(f"Unverified help reference at {i}")
        if any(inspect(s) for s in fields(row)):
            raise ValueError(f"Privacy screening match at {i}")
        x, y = encode_example(tokenizer, row, FULL.context)
        if len(x) != len(y) or sum(t != -100 for t in y) > 192:
            raise ValueError(f"Invalid model request at {i}")
        sizes.append(len(x))
        targets.append(compact(row))
    gate = Path(__file__).with_name("check-targets.mjs")
    checked = subprocess.run(["node", str(gate), "-"], cwd=ROOT, check=True,
                             input=("\n".join(targets)+"\n").encode(), stdout=subprocess.PIPE)
    report = checked.stdout.decode().strip()
    if not report.startswith("20000 targets checked"):
        raise ValueError("Incomplete registry validation")
    return dict(scope="local_correction_only", count=len(rows), categories=dict(COUNTS),
                parent_train_sha256=inv["files"]["train.json"], source_review_sha256=inv["manifest"],
                development_manifest_sha256=digest(frozen), source="V5 train and original local synthetic prompts",
                new_prompts=18000, replay=2000, new_prompts_human_reviewed=False,
                source_scope="Existing batch approval applies to unchanged V5 material only.",
                synthetic_review="Automatic privacy, source, target, length and split checks. No publication.",
                expected_tokens=sum(sizes), max_sequence=max(sizes), privacy_flags=0,
                normalized_collisions=0, target_report=report, checks_passed=True,
                checker_sha256=digest(gate), generator_sha256=digest(GENERATOR))


def prepare():
    from correction_data import generate
    if OUT.exists():
        raise FileExistsError("Preserve the existing correction run")
    before = digest(GENERATOR)
    rows = generate()
    print("Checking", len(rows), "records", flush=True)
    report = audit(rows)
    if before != report["generator_sha256"]:
        raise ValueError("Generator changed during preparation")
    OUT.mkdir()
    store(OUT/"train.json", rows)
    report["train_sha256"] = digest(OUT/"train.json")
    store(OUT/"manifest.json", report)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    prepare()
