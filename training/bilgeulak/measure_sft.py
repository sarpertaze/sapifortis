"""Measure the actual candidate lengths with the frozen local tokenizer, without training."""
from collections import Counter, defaultdict
import json
from itertools import batched
import sys
from tokenizers import Tokenizer

from check_prose import BASE, PIN, TOKENIZER, fingerprint, require, rows
from export import digest
from model import FULL, compact, prompt
from review_selection import inputs
from train import EPOCHS


def measure(folder):
    require(folder.resolve().parent == BASE.resolve(), "Invalid folder")
    pin = inputs(folder, "sft")[0]["sha256"]
    require(digest(TOKENIZER) == PIN, "Tokenizer changed")
    tok = Tokenizer.from_file(str(TOKENIZER))
    counts = defaultdict(Counter)
    families, texts, ids = {}, set(), set()
    for batch in batched(rows(folder/"sft.jsonl", pin), 256):
        requests = [prompt(r["text"], r.get("context")) for r in batch]
        answers = [compact(r["target"]) for r in batch]
        def sizes(strings):
            encoded = tok.encode_batch_fast(strings)
            require(tok.decode_batch([item.ids for item in encoded]) == strings, "Lossy tokenization")
            return [len(item)+1 for item in encoded]
        for row,a,b in zip(batch,sizes(requests),sizes(answers),strict=True):
            split = row["split"]
            require(row["reviewed"] is False and row["language"] == "en", "Unexpected candidate")
            for field in ("family","cluster"):
                require(families.setdefault((field,fingerprint(row[field])),split)==split, "Split leak")
            for field,seen in (("text",texts),("id",ids)):
                key = fingerprint(row[field])
                require(key not in seen, "Duplicate "+field)
                seen.add(key)
            require(a <= FULL.context-192 and b <= 192, "Outside inference limits")
            c = counts[split]
            c["rows"] += 1
            c["positions"] += a+b-1
            c["labels"] += b
            c["max_prefix"] = max(a,c["max_prefix"])
            c["max_reply"] = max(b,c["max_reply"])
    return dict(sft_sha256=pin,tokenizer_sha256=PIN,splits=counts,epochs=EPOCHS,
                training_positions=counts["train"]["positions"]*EPOCHS,
                target_positions=counts["train"]["labels"]*EPOCHS)


if __name__ == "__main__":
    print(json.dumps(measure(BASE/sys.argv[1]),indent=2))
