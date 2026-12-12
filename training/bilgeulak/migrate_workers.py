"""One-way copy of the verified local first pass. No training or export."""
import argparse
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

import torch

from dataset import check_inventory
from export import ROOT, digest, write
from pilot import CPU_THREADS, DATA_WORKERS, OUTPUT, coverage, exclusive, read

SOURCE = OUTPUT / "localDec12"
TARGET = OUTPUT / "localDec12W8"
PROOF = ROOT / "evidence/local/bilgeulak-v1/training"
MANIFEST = ROOT / ".cache/bilgeulak-data/dec12-local-pilot/review.json"
CHECKPOINT = "188b1cd3c12879343150b354867d2a071c684294b7c196ef700c8cbbb7bcba76"
CHANGES = {
    "pilot.py": "ab459faaf4e9a810d0c2b7ceb7c57a741c6838f7929871966b6acc520204aa58",
    "dataset.py": "71e7a1dffcd8bba49a8042461ab924f59ece45a1ee28ef273368822b47e01cb8",
    "workers.py": "1748be89d996ef4eb42ce190e2393d4329f5550429ecee1577139f2be0191c6a",
}
POSITIONS = 11_953_218


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_code(original):
    require(set(original) == {"model.py", "train.py", "pilot.py", "dataset.py"}, "Unexpected code pins")
    for name, sha in original.items():
        require(digest(PROOF / "first-pass-source" / name) == sha, "Archive changed: " + name)
    updated = original | CHANGES
    for name, sha in updated.items():
        require(digest(Path(__file__).with_name(name)) == sha, "Unapproved code: " + name)
    return updated


def check_data(folder, inventory):
    require(not (folder / "sft").exists() and digest(folder / "inventory.json") == inventory,
            "Unexpected SFT or inventory")
    data = check_inventory(MANIFEST, folder)
    manifest = read(MANIFEST)
    require(manifest["scope"] == "local_pretraining_only" and manifest["release_approved"] is False
            and manifest["human_reviewed"] is False and manifest["sha256"] == {"corpus": data["corpus"]}
            and digest(MANIFEST.with_name("corpus.jsonl")) == data["corpus"]
            and data["tokens"] == POSITIONS + 1, "Local corpus changed")


def validate(data):
    state = data["state"]
    require(state["pretrain"] == state["stage_completed"] == POSITIONS and state["steps"] == 1460
            and state["coverage"] == coverage(POSITIONS + 1, POSITIONS, 1)
            and state["epoch"] == state["cursor"] == state["sft_tokens"] == 0
            and "sft" not in state, "Expected completed first pass without SFT")
    model = data["model"]
    optimizer = data["optimizer"]
    require(len(model) == 74 and sum(t.numel() for t in model.values()) == 62_927_616,
            "Unexpected model")
    require(len(optimizer["state"]) == 74 and
            [i for group in optimizer["param_groups"] for i in group["params"]] == list(range(74)),
            "Unexpected optimizer")
    for i, tensor in enumerate(model.values()):
        slot = optimizer["state"][i]
        require(slot["step"].item() == state["steps"]
                and slot["exp_avg"].shape == slot["exp_avg_sq"].shape == tensor.shape,
                "Invalid optimizer step or shape")


def load(path):
    return torch.load(path, weights_only=True, map_location="cpu")


def compare(a, b):
    require(type(a) is type(b), "Checkpoint type changed")
    if isinstance(a, dict):
        require(list(a) == list(b), "Checkpoint keys changed")
        for key in a:
            compare(a[key], b[key])
    elif isinstance(a, (list, tuple)):
        for x, y in zip(a, b, strict=True):
            compare(x, y)
    elif torch.is_tensor(a):
        require(a.dtype == b.dtype and torch.equal(a, b), "Checkpoint tensor changed")
    else:
        require(a == b, "Checkpoint value changed")


def migrate():
    require(not TARGET.exists() and SOURCE.resolve() == OUTPUT.resolve() / SOURCE.name,
            "Expected original source and absent destination")
    require((DATA_WORKERS, CPU_THREADS) == (8, 8), "Expected eight workers and eight threads")
    with exclusive(SOURCE), TemporaryDirectory(dir=OUTPUT) as temp:
        stage = Path(temp) / TARGET.name
        stage.mkdir()
        src = SOURCE / "resume.pt"
        proof = read(PROOF / "first-pass-verified.json")
        require(digest(src) == CHECKPOINT == proof["sha256"], "First-pass SHA mismatch")
        data = load(src)
        validate(data)
        state = data["state"]
        require(state == read(SOURCE / f"pretrained-{POSITIONS}.json"), "First-pass state mismatch")
        original = state["fingerprint"]
        code = check_code(original["code"])
        check_data(SOURCE, original["inventory"])
        for name in ("inventory.json", "tokens.bin", "tokenizer.json"):
            copyfile(SOURCE / name, stage / name)
        check_data(stage, original["inventory"])
        state["fingerprint"] = dict(original, code=code, data_workers=8, cpu_threads=8)
        dest = stage / "resume.pt"
        torch.save(data, dest)
        saved = load(dest)
        validate(saved)
        compare(data, saved)
        require(digest(src) == CHECKPOINT, "Source changed")
        report = dict(source=SOURCE.name, source_sha256=CHECKPOINT, run=TARGET.name,
                      initial_sha256=digest(dest), scope="local_pretraining_only", archival_only=True,
                      human_reviewed=False, training_allowed=False, sft_allowed=False, export_allowed=False,
                      original=original, migrated=state, parameters=62_927_616, optimizer_states=74)
        write(stage / "migration.json", report)
        stage.rename(TARGET)
        return report["initial_sha256"]


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    print(migrate())
