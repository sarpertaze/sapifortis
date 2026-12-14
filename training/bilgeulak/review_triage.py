"""Rank candidate lines for manual checks. Never export text, decisions or clearances."""
import argparse
from collections import Counter, defaultdict, deque
from concurrent.futures import ProcessPoolExecutor
from itertools import batched
import hashlib
import json
from pathlib import Path
import re
import unicodedata

BASE = Path(__file__).resolve().parents[2]/".cache/bilgeulak-data"
RULES = {
    "email_shape": r"[\w.+-]@[\w.-]+\.[a-z]{2,}",
    "phone_shape": r"(?<!\w)(?:\+?\d[ .()/\-]*){9,15}(?!\w)",
    "street_shape": r"\b\d{1,5}\s+(?:\w+[ \t]+){1,3}(?:street|avenue|road|lane|boulevard|drive|terrace)\b",
    "dated_person_reference": r"\b(?:born|died|birth date|date of birth)\b[^\n.]{0,45}\b(?:19[2-9]\d|20[012]\d)\b",
    "rights_language": r"\b(?:all rights reserved|copyright|reprinted with|reproduction prohibited|used by permission|noncommercial|non-commercial)\b",
    "digitization_credit": r"\b(?:produced by|prepared by|digitized by|converted by|scanned by|proofreading team|transcribed by)\b",
}
PATTERNS = {k:re.compile(v,re.I) for k,v in RULES.items()}


def inspect(batch):
    result = []
    for n, raw in batch:
        row = json.loads(raw)
        fields = [row["text"]]
        if row.get("context"):
            fields.extend(c["text"] for c in row["context"])
        if row.get("target",{}).get("text"):
            fields.append(row["target"]["text"])
        text = unicodedata.normalize("NFKC","\n".join(fields))
        flags = [k for k, pattern in PATTERNS.items() if pattern.search(text)]
        if flags:
            result.append((n,row["source"],flags))
    return result


def batches(pool, stream):
    pending = deque()
    for batch in batched(enumerate(stream,1),256):
        pending.append(pool.submit(inspect,batch))
        if len(pending) >= 16:
            yield from pending.popleft().result()
    for item in pending:
        yield from item.result()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pool", choices=("english-200m-v1", "english-200m-v2"), default="english-200m-v1")
    args = parser.parse_args()
    report = dict(status="triage_only",rules=RULES,inputs={})
    with ProcessPoolExecutor(max_workers=8) as pool:
        for kind in ("corpus","holdout","sft"):
            folder = BASE/("sft-v4" if kind=="sft" else args.pool)
            pin = json.loads((folder/"review.json").read_bytes())["sha256"].get(kind)
            if kind=="holdout":
                pin = json.loads((folder/"inventory.json").read_bytes())["holdout_sha256"]
            with (folder/(kind+".jsonl")).open("rb") as stream:
                digest = hashlib.sha256()
                def verified():
                    for line in stream:
                        digest.update(line)
                        yield line
                flagged = {}
                counts = defaultdict(Counter)
                for number,source,flags in batches(pool,verified()):
                    flagged[number] = flags
                    counts[source].update(flags)
                if digest.hexdigest()!=pin:
                    raise ValueError("Changed candidate")
                report["inputs"][kind] = dict(sha256=pin,flagged_count=len(flagged),by_source=counts,lines=flagged)
    print(json.dumps(report,indent=2))


if __name__=="__main__":
    main()
