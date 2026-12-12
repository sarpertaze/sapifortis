"""Read-only book partition audit. Token counts come from the pinned capacity measurement."""
from collections import Counter
import csv
from hashlib import sha256
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "evidence/local/bilgeulak-v1/training"
CORPUS = ROOT / ".cache/bilgeulak-data/english-200m-v1-screened/corpus.jsonl"


def check():
    capacity = json.loads((EVIDENCE / "source-capacity-dec12.json").read_bytes())
    rows, tokens = capacity["rows"], capacity["tokens"]
    if rows.keys() != tokens.keys() or sum(tokens.values()) - 1 != capacity["positions"]:
        raise ValueError("Inconsistent capacity inventory")
    books = {key for key in rows if key.startswith("book-")}
    seen, parts = set(), {}
    for name in ("date-candidates", "needs-review"):
        totals = Counter(books=0, rows=0, tokens=0)
        with (EVIDENCE / "book-review" / (name + ".csv")).open(encoding="utf-8-sig", newline="") as file:
            records = csv.DictReader(file)
            if not {"book_id", "rows", "tokens", "reason"}.issubset(records.fieldnames or []):
                raise ValueError("Invalid header in " + name)
            for record in records:
                key = "book-" + record["book_id"]
                if not re.fullmatch(r"book-[1-9][0-9]*", key) or key not in books or key in seen:
                    raise ValueError(f"Invalid, unknown or repeated ID in {name}, line {records.line_num}")
                if int(record["rows"]) != rows[key] or int(record["tokens"]) != tokens[key]:
                    raise ValueError("Capacity mismatch for " + key)
                seen.add(key)
                totals.update(books=1, rows=rows[key], tokens=tokens[key])
        parts[name] = totals
    if not books or seen != books:
        raise ValueError(f"Incomplete book partition, missing {len(books - seen)} IDs")

    digest, actual = sha256(), Counter()
    with CORPUS.open("rb") as file:
        for line in file:
            digest.update(line)
            row = json.loads(line)
            key = row["source"]
            if key == "books-v1/pg-filtered":
                key = row["cluster"]
                if key not in seen or row["path"] != "https://www.gutenberg.org/ebooks/" + key[5:]:
                    raise ValueError("Unmatched book reference in corpus")
            actual[key] += 1
    if digest.hexdigest() != capacity["corpus_sha256"] or dict(actual) != rows:
        raise ValueError("Corpus fingerprint or row counts changed")
    return dict(valid=True, corpus_sha256=digest.hexdigest(), corpus_rows=actual.total(), parts=parts,
                books=len(books), book_rows=sum(actual[k] for k in books),
                book_tokens=sum(tokens[k] for k in books), token_source="source-capacity-dec12.json")


if __name__ == "__main__":
    try:
        print(json.dumps(check(), indent=2))
    except (OSError, ValueError, TypeError, KeyError, csv.Error) as error:
        print(json.dumps(dict(valid=False, error=str(error))))
        raise SystemExit(1)
