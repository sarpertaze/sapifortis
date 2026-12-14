"""Look for held-out prose paragraphs and SFT prompt collisions without printing text."""
from collections import Counter
import json
import sys

from check_prose import BASE, fingerprint, require, rows
from review_selection import inputs


def paragraphs(text):
    return {fingerprint(s) for s in text.split("\n\n") if len(s.strip()) >= 120}


def audit(pool, sft):
    protected = set()
    prompts = set()
    hits = Counter()
    for kind, folder in (("sft", sft), ("holdout", pool), ("corpus", pool)):
        pin = inputs(folder, kind)[0]["sha256"]
        for row in rows(folder/(kind+".jsonl"), pin):
            key = fingerprint(row["text"])
            if kind == "sft":
                require(key not in prompts, "Duplicate SFT prompt")
                prompts.add(key)
            else:
                hits["prompt_matches"] += int(key in prompts)
                if kind == "holdout":
                    protected.update(paragraphs(row["text"]))
                else:
                    hits["matching_paragraphs"] += len(protected.intersection(paragraphs(row["text"])))
            hits[kind] += 1
    return dict(hits, protected_paragraphs=len(protected))


if __name__ == "__main__":
    folders = [BASE/name for name in sys.argv[1:]]
    require(all(f.resolve().parent == BASE.resolve() for f in folders), "Invalid folder")
    report = audit(*folders)
    print(json.dumps(report))
    raise SystemExit(int(bool(report["prompt_matches"] or report["matching_paragraphs"])))
