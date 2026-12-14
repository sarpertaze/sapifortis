"""Read-only candidate audit with the frozen localDec12 tokenizer and temporary hash index."""
import argparse
from collections import Counter, defaultdict
from contextlib import closing
import hashlib
from itertools import batched
import json
from pathlib import Path
import sqlite3
import unicodedata

from tokenizers import Tokenizer

CACHE = Path(__file__).resolve().parents[2] / ".cache"
BASE = CACHE / "bilgeulak-data"
TOKENIZER = CACHE / "bilgeulak-training/localDec12/tokenizer.json"
PIN = "27e4510e2079e6e30c1efda9746259993db1e610f10b71b87ed944fe2a6eedb8"


def require(value, message):
    if not value:
        raise ValueError(message)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "Repeated JSON key")
    return obj


def fingerprint(text):
    text = " ".join(unicodedata.normalize("NFKC", text).casefold().split())
    require(text, "Missing normalized field")
    return hashlib.sha256(text.encode()).digest()


def pending(obj):
    for key in ("human_reviewed", "reviewed", "release_approved", "training", "commercial",
                "distribution", "no_personal_data", "approved", "training_allowed", "export_allowed",
                "sft_allowed", "authorized", "confirmed", "approval"):
        require(obj.get(key, False) is False, "Unexpected approval: " + key)
    require(not obj.get("reviewer") and obj.get("accepted", 0) == 0, "Unexpected reviewer or acceptance")


def rows(path, expected):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while line := file.readline(262145):
            require(len(line) <= 262144, "Oversized row")
            digest.update(line)
            yield json.loads(line, object_pairs_hook=unique)
    require(digest.hexdigest() == expected, "Fingerprint mismatch: " + path.name)


def inspect(folder, tok, index):
    inventory = json.loads((folder / "inventory.json").read_bytes(), object_pairs_hook=unique)
    raw = (folder / "review.json").read_bytes()
    require(hashlib.sha256(raw).hexdigest() == inventory["review_sha256"], "Review changed")
    review = json.loads(raw, object_pairs_hook=unique)
    for obj in (inventory, review, *review["sources"].values()):
        pending(obj)
    hashes = review["sha256"]
    require(set(hashes) <= {"corpus", "holdout"} and inventory.get("sha256", hashes) == hashes,
            "Unexpected or inconsistent candidate pins")
    require(review.get("counts", inventory["counts"]) == inventory["counts"], "Review counts changed")
    require(hashes["corpus"] == inventory.get("candidate_sha256", hashes["corpus"]), "Corpus pin mismatch")
    files = {"train": ("corpus", hashes["corpus"])}
    holdout = inventory.get("holdout_sha256", hashes.get("holdout"))
    require(bool(holdout) == (folder / "holdout.jsonl").exists()
            and hashes.get("holdout", holdout) == holdout, "Missing or unpinned holdout")
    if holdout:
        files["holdout"] = ("holdout", holdout)
    counts = defaultdict(Counter)
    totals = Counter()
    for split, (name, pin) in files.items():
        for batch in batched(rows(folder / (name + ".jsonl"), pin), 128):
            texts = [r["text"] for r in batch]
            for r, enc in zip(batch, tok.encode_batch_fast(texts), strict=True):
                pending(r)
                source = r["source"]
                require(source in review["sources"] and r["language"] == "en"
                        and r["split"] == split and r["reviewed"] is False, "Unexpected candidate")
                require(min(enc.ids) >= 2, "Reserved token in prose")
                keys = tuple(fingerprint(r[k]) for k in ("id", "text", "family", "cluster"))
                index.execute("INSERT INTO records VALUES (?,?,?,?,?,?)", (*keys, source, split))
                counter = counts[source]
                counter[split] += 1
                counter[split + "_bytes"] += len(r["text"].encode())
                counter[split + "_text_tokens"] += len(enc)
                counter[split + "_tokens"] += len(enc) + 2
                totals[split] += 1
                totals[split + "_tokens"] += len(enc) + 2
    require(totals["train"] and set(counts) == set(inventory["counts"]), "Unexpected source list")
    for source, entry in inventory["counts"].items():
        expected = {"train": entry} if isinstance(entry, int) else entry
        for field in ("train", "holdout", "train_bytes", "holdout_bytes"):
            if field in expected or not field.endswith("_bytes"):
                require(counts[source][field] == expected.get(field, 0), "Count mismatch: " + source + "/" + field)
    return dict(sources=counts, totals=totals, review_sha256=inventory["review_sha256"],
                corpus_sha256=hashes["corpus"], holdout_sha256=holdout)


def audit(names):
    raw = TOKENIZER.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == PIN, "Tokenizer changed")
    tok = Tokenizer.from_str(raw.decode())
    folders = {}
    with closing(sqlite3.connect("")) as index:
        index.execute("PRAGMA temp_store=FILE")
        index.execute("CREATE TABLE records (id, text_hash, family, cluster, source, split)")
        for name in names:
            folder = BASE / name
            require(folder.resolve().parent == BASE.resolve() and folder.name not in folders, "Unsafe or repeated folder")
            folders[folder.name] = inspect(folder, tok, index)
        def groups(key, condition):
            query = f"SELECT count(*) FROM (SELECT {key} FROM records GROUP BY {key} HAVING {condition})"
            return index.execute(query).fetchone()[0]
        issues = dict(duplicate_ids=groups("id", "count(*)>1"),
                      duplicate_texts=groups("text_hash", "count(*)>1"),
                      cross_source_texts=groups("text_hash", "min(source)<>max(source)"),
                      split_families=groups("family", "min(split)<>max(split)"),
                      split_clusters=groups("cluster", "min(split)<>max(split)"))
    return dict(tokenizer_sha256=PIN, folders=folders, issues=issues, valid=not any(issues.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folders", nargs="+")
    result = audit(parser.parse_args().folders)
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["valid"] else 1)
