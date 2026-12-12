"""Offline CPU-only next-token loss on the English independent command texts."""
import hashlib
import json
import math
from pathlib import Path

import torch
from tokenizers import Tokenizer

from model import FULL, Model


ROOT = Path(__file__).resolve().parents[2]
RUN = ROOT / ".cache/bilgeulak-training/localDec12"
REPORTS = ROOT / "evidence/local/bilgeulak-v1/training"
CASES = ROOT / "tests/bilgeulak/independent-cases.json"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


@torch.inference_mode()
def measure(model, sequences, byte_count):
    losses = []
    for sequence in sequences:
        logits = model(sequence[:, :-1])
        losses.append(torch.nn.functional.cross_entropy(
            logits[0], sequence[0, 1:], reduction="none").double().sum().item())
    nats = math.fsum(losses) / byte_count
    return {"nats_per_byte": nats, "bits_per_byte": nats / math.log(2)}


def main():
    torch.set_num_threads(2)
    record = read(REPORTS / "first-pass-verified.json")
    checkpoint = RUN / "resume.pt"
    checkpoint_hash = digest(checkpoint)
    if checkpoint_hash != record["sha256"]:
        raise ValueError("Checkpoint differs from the verified first pass")
    saved = torch.load(checkpoint, map_location="cpu", weights_only=True, mmap=True)
    state = saved["state"]
    fp = state["fingerprint"]
    inventory = RUN / "inventory.json"
    tokenizer = RUN / "tokenizer.json"
    if (state["pretrain"] != record["positions"] or state["sft_tokens"] != 0
            or fp["model"] != FULL.hf() or digest(Path(__file__).with_name("model.py")) != fp["code"]["model.py"]
            or digest(inventory) != fp["inventory"] or digest(tokenizer) != read(inventory)["files"]["tokenizer.json"]):
        raise ValueError("Run, model or tokenizer mismatch")

    tok = Tokenizer.from_file(str(tokenizer))
    texts = [row[1] for row in read(CASES)["en"]]
    sequences = []
    for text in texts:
        ids = tok.encode(text, add_special_tokens=False).ids
        if not ids or min(ids) < 2 or tok.decode(ids) != text:
            raise ValueError("Unexpected command tokenization")
        sequences.append(torch.tensor([[0, *ids]], dtype=torch.long, device="cpu"))
    byte_count = sum(len(text.encode("utf-8")) for text in texts)
    torch.random.default_generator.manual_seed(fp["seed"])
    with torch.device("cpu"):
        model = Model(FULL).eval()
    random = measure(model, sequences, byte_count)
    model.load_state_dict(saved["model"], strict=True)
    actual = measure(model, sequences, byte_count)
    result = {
        "run": RUN.name, "checkpoint_sha256": checkpoint_hash, "positions": state["pretrain"],
        "tokenizer_sha256": digest(tokenizer), "fixture": CASES.relative_to(ROOT).as_posix(),
        "fixture_sha256": digest(CASES), "commands": len(texts), "utf8_bytes": byte_count,
        "scored_tokens": sum(s.numel() - 1 for s in sequences), "random_seed": fp["seed"],
        "device": "cpu", "torch": str(torch.__version__), "parameters": sum(p.numel() for p in model.parameters()),
        "protocol": "English text only, BOS per command, no EOS. Total negative log likelihood / total UTF-8 bytes.",
        "scope": "Diagnostic only. No decontamination check, action generation or task accuracy evaluation.",
        "random": random, "checkpoint": actual,
        "bits_per_byte_reduction": random["bits_per_byte"] - actual["bits_per_byte"],
    }
    print(json.dumps(result, indent=2, allow_nan=False))
    (REPORTS / "base-diagnostic.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
