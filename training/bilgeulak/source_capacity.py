"""Measure available positions by book ID and source, without creating training data."""
import json
from collections import Counter
from itertools import batched
from pathlib import Path
from dataset import rows, vocabulary_sample
from export import digest
from model import FULL
from train import tokenizer_for

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT/".cache/bilgeulak-data"
EVIDENCE = ROOT/"evidence/local/bilgeulak-v1/training"


def main():
    full = BASE/"english-200m-v1/corpus.jsonl"
    subset = BASE/"english-200m-v1-screened"
    path = subset/"corpus.jsonl"
    pin = json.loads((subset/"selection.json").read_bytes())["corpus"]
    if digest(full)!=pin["original_sha256"] or digest(path)!=pin["remaining_sha256"]:
        raise ValueError("Changed corpus")
    tok = tokenizer_for(vocabulary_sample(r["text"] for r in rows(full)),FULL.vocab)
    counts, tokens = Counter(), Counter()
    for batch in batched(rows(path),256):
        encoded = tok.encode_batch_fast([row["text"] for row in batch])
        for row,enc in zip(batch,encoded,strict=True):
            key = row["source"]
            if key == "books-v1/pg-filtered":
                key = row["cluster"]
                if not key.startswith("book-") or row["path"]!="https://www.gutenberg.org/ebooks/"+key[5:]:
                    raise ValueError("Invalid book ID")
            counts[key] += 1
            tokens[key] += len(enc)+2
    if counts.total()!=pin["remaining"] or digest(path)!=pin["remaining_sha256"]:
        raise ValueError("Corpus changed during measurement")
    result = dict(corpus_sha256=pin["remaining_sha256"],vocabulary_source=pin["original_sha256"],
                  tokens=tokens,rows=counts,positions=tokens.total()-1)
    with (EVIDENCE/"source-capacity-dec12.json").open("x",encoding="utf8") as f:
        json.dump(result,f,indent=2,sort_keys=True)
    print(counts.total(),tokens.total()-1,len(tokens))


if __name__=="__main__":
    main()
