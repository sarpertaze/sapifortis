"""Review gates for user-supplied English corpora, streamed to a local uint16 cache."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unicodedata

import numpy as np
from tokenizers import Tokenizer

from export import digest, write
from model import FULL, compact, prompt


def unique(pairs):
    d = {}
    for k, v in pairs:
        if k in d:
            raise ValueError("Repeated JSON key")
        d[k] = v
    return d


def read_json(text):
    return json.loads(text, object_pairs_hook=unique)


def rows(path):
    with path.open(encoding="utf8") as f:
        for line in f:
            if len(line) > 65536:
                raise ValueError("Chunk each document before review")
            yield read_json(line)


def required(values, *fields):
    if not all(isinstance(values.get(k), str) and values[k].strip() for k in fields):
        raise ValueError("Missing source, review or row metadata")


def fingerprint(value):
    return hashlib.sha256(value.encode()).digest()


def review(path):
    manifest = read_json(path.read_text(encoding="utf8"))
    if not manifest.get("sources") or not manifest.get("sha256"):
        raise ValueError("Missing review metadata")
    if manifest.get("human_reviewed") is False:
        raise ValueError("Automated screening does not establish independent review")
    for source in manifest["sources"].values():
        if source.get("human_reviewed") is False or source.get("review_method") == "automated_dec12_screen":
            raise ValueError("Automated screening does not establish independent review")
        required(source, "revision", "source", "license", "reviewer", "evidence")
        if not all(source.get(k) is True for k in ("commercial", "training", "distribution", "no_personal_data")):
            raise ValueError("Unresolved rights or privacy review")
        if re.search(r"\b(?:NC|unresolved|unknown|pending|non[- ]?commercial|research[- ]only)\b", source["license"], re.I):
            raise ValueError("Ineligible license")
    return manifest


def normalize(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def verify(path, sft_path=None):
    manifest = review(path)
    checks = {"corpus": (path, manifest)}
    if sft_path is not None:
        if set(manifest["sha256"]) != {"corpus"}:
            raise ValueError("Do not replace a combined manifest's SFT data")
        sft = review(sft_path)
        if set(sft["sha256"]) != {"sft"}:
            raise ValueError("Expected an SFT-only manifest")
        checks["sft"] = sft_path, sft
    elif "sft" in manifest["sha256"]:
        checks["sft"] = path, manifest
    if set(manifest["sha256"]) not in ({"corpus"}, {"corpus", "sft"}):
        raise ValueError("Expected a corpus review")
    seen_ids, seen_text, splits = set(), {}, {}
    counts = {}
    for name, (review_path, source_manifest) in checks.items():
        file = review_path.parent / (name + ".jsonl")
        batch = source_manifest.get("scope") == "local_batch"
        if batch:
            from batch_review import validate
            validate(review_path, name, source_manifest)
        if digest(file) != source_manifest["sha256"][name]:
            raise ValueError("Review manifest hash mismatch")
        for row in rows(file):
            required(row, "id", "language", "family", "cluster", "split", "source", "text")
            # Batch decisions cover the pinned original bytes, never a rewritten per-row claim.
            eligible = (row.get("reviewed") is False and "human_reviewed" not in row if batch
                        else row.get("reviewed") is True and row.get("human_reviewed") is not False)
            if row["language"] != "en" or not eligible or row["source"] not in source_manifest["sources"]:
                raise ValueError("Unreviewed, unknown or non-English record")
            split = row["split"]
            if split not in ("train", "valid", "test") or (name == "corpus" and split != "train"):
                raise ValueError("Invalid data split")
            if normalize(row["id"]) in seen_ids:
                raise ValueError("Duplicate row id")
            seen_ids.add(normalize(row["id"]))
            for field in ("family", "cluster"):
                if splits.setdefault((field, normalize(row[field])), split) != split:
                    raise ValueError("Family or near-duplicate crosses data splits")
            text = normalize(row["text"])
            key = fingerprint(text)
            if key in seen_text:
                raise ValueError("Duplicate normalized input")
            seen_text[key] = split
            compact(row["text"])
            if name == "sft":
                required(row, "task")
                if any(k in row for k in ("approval", "authorized", "confirmed", "executed")):
                    raise ValueError("Untrusted authority field")
                prompt(row["text"], row.get("context"))
                target = row["target"]
                compact(target)
                kind = target["kind"]
                if type(target.get("schema_version")) != int or target["schema_version"] != 1:
                    raise ValueError("Unsupported proposal version")
                if kind == "help_answer":
                    required(target, "text")
                    if set(target) != {"kind", "schema_version", "text", "sources"} or not 1 <= len(target["sources"]) <= 4:
                        raise ValueError("Unsupported Help response")
                    for ref in target["sources"]:
                        required(ref, "id", "sha256")
                        if set(ref) != {"id", "sha256"}:
                            raise ValueError("Invalid citation")
                elif kind in ("unsupported", "clarify"):
                    if set(target) != {"kind", "schema_version"}:
                        raise ValueError("Invalid abstention")
                elif kind != "action":
                    raise ValueError("Unknown target kind")
            bucket = name + "_" + split
            counts[bucket] = counts.get(bucket, 0) + 1
        if digest(file) != source_manifest["sha256"][name]:
            raise ValueError("Data changed during validation")
    if not counts.get("corpus_train"):
        raise ValueError("Missing reviewed pretraining corpus")
    if "sft" not in checks:
        return manifest, counts
    if not all(counts.get(k) for k in ("sft_train", "sft_valid", "sft_test", "corpus_train")):
        raise ValueError("Missing review or evaluation split")
    result = subprocess.run(["node", str(Path(__file__).with_name("check-targets.mjs")),
                             str(checks["sft"][0].parent / "sft.jsonl")], capture_output=True, timeout=300)
    if result.returncode:
        raise ValueError("Broker or Help target validation failed: " +
                         result.stderr[-800:].decode(errors="replace"))
    return manifest, counts


def check_inventory(path, out, sft_path=None, need_sft=False):
    inventory = read_json((out / "inventory.json").read_text(encoding="utf8"))
    if digest(path) != inventory["manifest"]:
        raise ValueError("Reviewed corpus manifest changed")
    for name in ("tokenizer.json", "tokens.bin"):
        if digest(out / name) != inventory["files"][name]:
            raise ValueError("Prepared data changed")
    if (out / "tokens.bin").stat().st_size != inventory["tokens"] * 2:
        raise ValueError("Corrupt token count")
    if need_sft:
        file = out / "sft" / "inventory.json"
        if not file.is_file():
            raise ValueError("Use attach-sft before supervised training")
        supervised = read_json(file.read_text(encoding="utf8"))
        if (supervised["corpus"] != digest(out / "inventory.json")
                or supervised["manifest"] != digest(sft_path or path)):
            raise ValueError("Supervised review or base corpus changed")
        for name in ("train.json", "valid.json", "test.json"):
            if digest(out / "sft" / name) != supervised["files"][name]:
                raise ValueError("Prepared SFT data changed")
    return inventory


def vocabulary_sample(texts, byte_limit=16 * 1024 * 1024):
    """Bound BPE merge statistics on the laptop. The shuffled token stream still uses all rows."""
    for text in texts:
        yield text
        byte_limit -= len(text.encode("utf8"))
        if byte_limit <= 0:
            break


def prepare(path, out, tokenizer_for, encode_example, sft_path=None):
    reviewed = digest(path)
    manifest, counts = verify(path, sft_path)
    def corpus():
        for row in rows(path.parent / "corpus.jsonl"):
            yield row["text"]

    tok = tokenizer_for(vocabulary_sample(corpus()), FULL.vocab)
    tok.save(str(out / "tokenizer.json"))
    with (out / "tokens.bin").open("xb") as target:
        for text in corpus():
            ids = tok.encode(text).ids
            if tok.decode(ids) != text:
                raise ValueError("Lossy tokenizer")
            target.write(np.asarray([0, *ids, 1], dtype="<u2").tobytes())
    if digest(path) != reviewed or digest(path.parent / "corpus.jsonl") != manifest["sha256"]["corpus"]:
        raise ValueError("Corpus changed during preparation")
    tokens = (out / "tokens.bin").stat().st_size // 2
    write(out / "inventory.json", dict(manifest=reviewed, documents=counts["corpus_train"], tokens=tokens,
          text_tokens=tokens - 2 * counts["corpus_train"], corpus=manifest["sha256"]["corpus"],
          files={name: digest(out / name) for name in ("tokens.bin", "tokenizer.json")}))
    if "sft_train" in counts:
        attach_sft(path, out, encode_example, sft_path)


def attach_sft(path, out, encode_example, sft_path=None):
    if (out / "sft").exists():
        raise ValueError("The SFT split is frozen. Choose a new experiment instead of replacing it")
    base = digest(out / "inventory.json")
    check_inventory(path, out)
    source = sft_path or path
    reviewed = digest(source)
    _, counts = verify(path, sft_path)
    if not 20000 <= counts.get("sft_train", 0) <= 100000:
        raise ValueError("The approved SFT plan requires 20,000–100,000 distinct training records")
    tok = Tokenizer.from_file(str(out / "tokenizer.json"))
    splits = {s: [] for s in ("train", "valid", "test")}
    for row in rows(source.parent / "sft.jsonl"):
        x, y = encode_example(tok, row, FULL.context)
        if len(y) - y.count(-100) > 192:
            raise ValueError("Exceeds the worker response budget")
        if y.count(-100) + 1 > FULL.context - 192:
            raise ValueError("Exceeds the worker input budget")
        splits[row["split"]].append(row)
    if (digest(source) != reviewed or digest(source.parent / "sft.jsonl") != review(source)["sha256"]["sft"]
            or base != digest(out / "inventory.json")):
        raise ValueError("Sources changed during preparation")
    check_inventory(path, out)
    with tempfile.TemporaryDirectory(dir=out) as staging:
        ready = Path(staging) / "sft"
        ready.mkdir()
        for k, data in splits.items():
            write(ready / (k + ".json"), data)
        write(ready / "inventory.json", dict(manifest=reviewed, corpus=base, counts=counts,
              files={f.name: digest(f) for f in ready.iterdir()}))
        ready.rename(out / "sft")
