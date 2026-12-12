"""CPU-only data sizing. Vocabulary for estimates is ephemeral. Never mark examples approved."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
from hashlib import sha256
from itertools import batched
from dataset import normalize, rows, vocabulary_sample
from export import digest
from model import FULL, compact, prompt
from train import EPOCHS, tokenizer_for

BASE = Path(__file__).resolve().parents[2] / ".cache/bilgeulak-data"


def audit(folder, version="sft-v4"):
    corpus = folder / "corpus.jsonl"
    sft = BASE / version / "sft.jsonl"
    expected = json.loads((folder/"review.json").read_text("utf8"))
    assert digest(corpus) == expected["sha256"]["corpus"]
    assert digest(sft) == json.loads((sft.parent/"inventory.json").read_text("utf8"))["sha256"]["sft"]
    tok = tokenizer_for(vocabulary_sample(r["text"] for r in rows(corpus)), FULL.vocab)
    def batches(path):
        for group in batched(rows(path),128):
            texts = [r["text"] for r in group]
            tokens = [item.ids for item in tok.encode_batch_fast(texts)]
            if texts != tok.decode_batch(tokens):
                raise ValueError("Lossy candidate tokenization")
            yield from zip(group,tokens)
    ids, inputs, groups = set(), set(), {}
    by_source, counts, lengths = Counter(), Counter(), Counter()
    issues = []
    for split, path in (("train",corpus),("holdout",folder/"holdout.jsonl"),("sft",sft)):
        for r, tokens in batches(path):
            assert not r["reviewed"] and r["language"] == "en"
            fingerprint = sha256(normalize(r["text"]).encode()).digest()
            assert r["id"] not in ids and fingerprint not in inputs
            inputs.add(fingerprint)
            ids.add(r["id"])
            part = r["split"] if split=="sft" else split
            for key in ("cluster","family"):
                assert groups.setdefault((key, normalize(r[key])),part) == part
            if split != "sft":
                assert r["split"] == split
                assert min(tokens)>=2
                by_source[r["source"]+"_"+part] += len(tokens)+2
                counts[part] += 1
                lengths[part] += len(tokens)+2
            else:
                a = prompt(r["text"], r.get("context"))
                b = compact(r["target"])
                prefix, response = len(tok.encode(a).ids)+1, len(tok.encode(b).ids)+1
                assert tok.decode(tok.encode(a).ids)==a and tok.decode(tok.encode(b).ids)==b
                if prefix > FULL.context-192 or response > 192 or len(a.encode())>8192:
                    issues.append(dict(id=r["id"], prefix=prefix, response=response))
                counts["sft_"+part] += 1
                lengths["sft_"+part] += prefix + response - 1
                lengths["labels_"+part] += response
    capacity = lengths["train"] - 1
    result = dict(status="candidate_sizing_only", approved=False, vocabulary=tok.get_vocab_size(),
                  corpus_sha256=digest(corpus), sft_sha256=digest(sft), documents=counts,
                  tokens=lengths, tokens_by_source=by_source, single_pass_positions=capacity,
                  missing_for_50m=max(0,50000000-capacity), passes_needed_for_50m=math.ceil(50000000/capacity),
                  sft_three_epoch_positions=EPOCHS*lengths["sft_train"], incompatible=issues)
    print(json.dumps(result,ensure_ascii=False,indent=2))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--sft", choices=("sft-v1","sft-v2","sft-v3","sft-v4"), default="sft-v4")
    args=parser.parse_args()
    folder=(BASE/args.run).resolve()
    if folder.parent != BASE.resolve():
        raise ValueError("Use a local candidate set")
    audit(folder,args.sft)
