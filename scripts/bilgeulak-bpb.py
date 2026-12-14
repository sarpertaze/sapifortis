"""Run Karpathy nanochat's unchanged evaluate_bpb on the local Bilgeulak checkpoint."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
from urllib.request import urlopen

import torch
from safetensors.torch import load_file
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[1]
REV = "92d63d4e8bb4df75c3b71618f31ddde2378b2bcd"
FILES = {
    "LICENSE": "42bb09f339a8af8b90d3b4969b6f6e4ba4aff3b5c614103b031fccdf71c8f772",
    "nanochat/loss_eval.py": "00faad1e0ae8912022f79ee4bf583c4f9b4c058e4523c5674144648c49229fd6",
}
PROBES = [
    "Which tabs would be kept if I muted the other ones?",
    "I need instructions for an interrupted file transfer.",
    "Where do I check the installed language directions?",
    "Explain how to open the Help Center without downloading a model.",
]

def evaluator(fetch):
    folder = ROOT / ".cache/bilgeulak-nanochat"
    folder.mkdir(parents=True, exist_ok=True)
    for name, digest in FILES.items():
        path = folder / Path(name).name
        if fetch and not path.exists():
            with urlopen(f"https://raw.githubusercontent.com/karpathy/nanochat/{REV}/{name}", timeout=20) as response:
                data = response.read(100_000)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError("Unverified upstream file")
            path.write_bytes(data)
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Invalid {name} at {REV}")
    ns = {}
    exec(compile(data, str(path), "exec"), ns)
    return ns["evaluate_bpb"]

class Adapter:
    def __init__(self, model):
        self.model = model
        self.nats = 0.
    def get_device(self):
        return torch.device("cpu")
    def __call__(self, x, y, loss_reduction):
        loss = torch.nn.functional.cross_entropy(self.model(x).transpose(1, 2), y, reduction=loss_reduction)
        self.nats += loss.double().sum().item()
        return loss

def main():
    args = argparse.ArgumentParser()
    args.add_argument("--fetch", action="store_true")
    args.add_argument("--full", action="store_true")
    args.add_argument("--resume", action="store_true", help="Measure a trusted local optimizer checkpoint")
    args.add_argument("--holdout", type=Path, help="Independent reviewed holdout manifest")
    args.add_argument("--dir", type=Path, default=ROOT / ".cache/bilgeulak-training/smoke")
    args = args.parse_args()
    evaluate = evaluator(args.fetch)
    sys.path.insert(0, str(ROOT / "training/bilgeulak"))
    from model import Model, TINY, FULL
    from dataset import review, rows
    from export import digest
    torch.set_num_threads(4)
    model = Model(FULL if args.full else TINY).eval()
    weights = args.dir / ("resume.pt" if args.resume else "model.safetensors")
    start_hash = digest(weights)
    if args.resume:
        if args.dir.resolve().parent != (ROOT / ".cache/bilgeulak-training").resolve():
            raise ValueError("Only local experiment checkpoints are supported")
        snapshot = torch.load(weights, map_location="cpu", weights_only=True, mmap=True)
        if args.full:
            state = snapshot["state"]
            inventory = args.dir / "inventory.json"
            if (not state.get("stage_completed") or state.get("sft") or
                state["fingerprint"]["inventory"] != digest(inventory) or
                json.loads(inventory.read_text("utf8"))["files"]["tokenizer.json"] != digest(args.dir/"tokenizer.json")):
                raise ValueError("Expected a completed pretraining stage with matching data")
        model.load_state_dict(snapshot["model"])
    else:
        model.load_state_dict(load_file(str(weights)))
    tokenizer = Tokenizer.from_file(str(args.dir / "tokenizer.json"))
    # Each mapped Unicode character in a byte-level BPE token represents one original byte.
    sizes = torch.tensor([len(tokenizer.id_to_token(i)) if i >= 2 else 0 for i in range(tokenizer.get_vocab_size())])
    batches = []
    nbytes = 0
    texts = PROBES
    fixture = "engineering probes only"
    if args.holdout:
        manifest = review(args.holdout)
        path = args.holdout.parent / "holdout.jsonl"
        if digest(path) != manifest["sha256"]["holdout"]:
            raise ValueError("Evaluation data changed")
        texts = []
        for row in rows(path):
            if (row["split"] != "holdout" or row["language"] != "en" or row["reviewed"] is not True
                    or row["source"] not in manifest["sources"] or not row["text"].strip()):
                raise ValueError("Unreviewed evaluation document")
            texts.append(row["text"])
        if not texts or digest(path) != manifest["sha256"]["holdout"]:
            raise ValueError("Empty or changed evaluation data")
        fixture = digest(path)
    for text in texts:
        ids = torch.tensor([[0] + tokenizer.encode(text).ids])
        y = ids[:, 1:].contiguous()
        if sizes[y].sum().item() != len(text.encode()):
            raise ValueError("Token byte mapping mismatch")
        nbytes += len(text.encode())
        for offset in range(0, y.size(1), model.shape.context):
            stop = min(offset + model.shape.context, y.size(1))
            batches.append((ids[:, offset:stop], y[:, offset:stop]))
    adapter = Adapter(model)
    score = evaluate(adapter, batches, len(batches), sizes)
    reference = adapter.nats / (math.log(2)*nbytes)
    if not math.isclose(score, reference, rel_tol=1e-5) or digest(weights) != start_hash:
        raise ValueError("BPB mismatch")
    print(json.dumps(dict(nanochat=REV, checkpoint=start_hash,
        fixture=fixture, bytes=nbytes, count=len(batches), bpb=score, reference=reference)))

if __name__ == "__main__":
    main()
