"""Create a separate, unapproved subset. Keep original line numbers for review."""
from hashlib import sha256
from itertools import batched
from pathlib import Path
import json

from dataset import rows, vocabulary_sample
from export import digest, write
from model import FULL
from review_selection import fresh, inputs, read
from review_server import BASE
from train import tokenizer_for

EVIDENCE = BASE.parent.parent/"evidence/local/bilgeulak-v1/training"


def separate(folder, stage, kind, screening, sizing, tokenizer):
    binding = inputs(folder,kind)[0]
    if screening["sha256"] != binding["sha256"]:
        raise ValueError("Different screening snapshot")
    split = "train" if kind=="corpus" else kind
    flags = {int(n):values for n,values in screening["lines"].items()}
    total = removed = 0
    raw_hash = sha256()
    out = stage/(kind+".jsonl")
    with (folder/out.name).open("rb") as src, out.open("xb") as dst, (stage/(kind+"-excluded.jsonl")).open("xb") as log:
        for batch in batched(enumerate(src,1),512):
            excluded = []
            for n,line in batch:
                raw_hash.update(line)
                total += 1
                if n not in flags:
                    dst.write(line)
                    continue
                row = json.loads(line)
                excluded.append(row["text"])
                item = dict(line=n,id=row["id"],reasons=flags.pop(n),sha256=sha256(line.rstrip(b"\r\n")).hexdigest())
                log.write((json.dumps(item)+"\n").encode())
            if excluded:
                removed += sum(len(x)+2 for x in tokenizer.encode_batch_fast(excluded))
    if flags or total != sizing["documents"][split] or raw_hash.hexdigest()!=binding["sha256"]:
        raise ValueError("Inconsistent source or line counts")
    count = len(screening["lines"])
    if count != screening["flagged_count"]:
        raise ValueError("Inconsistent exclusion count")
    return dict(original_sha256=binding["sha256"],remaining_sha256=digest(out),
                excluded_sha256=digest(stage/(kind+"-excluded.jsonl")),excluded=count,remaining=total-count,
                excluded_tokens=removed,estimated_remaining_tokens=sizing["tokens"][split]-removed)


def main():
    folder = BASE/"english-200m-v1"
    report = EVIDENCE/"triage-dec12.json"
    sizing = read(EVIDENCE/"english-200m-v1-full-sizing.json")
    screening = read(report)["inputs"]
    if sizing["corpus_sha256"] != screening["corpus"]["sha256"] or sizing["vocabulary"]!=FULL.vocab:
        raise ValueError("Sizing snapshot changed")
    tok = tokenizer_for(vocabulary_sample(row["text"] for row in rows(folder/"corpus.jsonl")),FULL.vocab)
    with fresh(BASE/"english-200m-v1-screened") as stage:
        result = dict(status="unreviewed_subset",screening_sha256=digest(report),
                      method="Full-pool BPE estimate minus excluded line lengths. Review uses original row IDs and line numbers.")
        for kind in ("corpus","holdout"):
            result[kind] = separate(folder,stage,kind,screening[kind],sizing,tok)
        result["estimated_positions"] = result["corpus"]["estimated_remaining_tokens"]-1
        write(stage/"selection.json",result)
        print(json.dumps(result,indent=2))


if __name__=="__main__":
    main()
