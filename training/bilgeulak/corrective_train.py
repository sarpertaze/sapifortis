"""One local correction pass. Default invocation checks inputs without training."""
import argparse
from contextlib import closing
from pathlib import Path
import random
import time

import torch
from tokenizers import Tokenizer

from export import digest, write
from model import FULL, Model
from pilot import evaluate, exclusive, read
from train import OUTPUT, SEED, Trainer, encode_example
from workers import CPU_THREADS, DATA_WORKERS, ordered_batches

SOURCE = OUTPUT / "bilgeulak200m"
OUT = OUTPUT / "bilgeulak200m-correction1"
GENERATOR = Path(__file__).with_name("correction_data.py")
PINS = {
    "epoch-1.pt": "d3a05d65bb955e1f8440cfbec865622cd4c02d74e5d94fe9fedfb69da1fa414d",
    "tokenizer.json": "299b32057e0b2f4713ecfd77913864081f127792ca1b52279097229065f9fdce",
    "sft/valid.json": "f37aab6b6a301173fb5b8e572d8351d87d1bdedef2bfae9fcd6acc97dfd52482",
    "valid-epoch-1.json": "02614d4be15592edebe9ef582d7616a67f37bc5bb643c410ae12dc6f3f5a9b91",
}
TOTAL, ACCUM, SAVE, VALIDATE = 20000, 4, 1000, 5000
LR = 1e-5


def inputs():
    for name, pin in PINS.items():
        if digest(SOURCE / name) != pin:
            raise ValueError("Changed original artifact " + name)
    manifest = read(OUT / "manifest.json")
    train_hash = digest(OUT / "train.json")
    if (manifest.get("scope") != "local_correction_only" or manifest.get("checks_passed") is not True
            or manifest.get("generator_sha256") != digest(GENERATOR)
            or manifest.get("count") != TOTAL or manifest.get("train_sha256") != train_hash):
        raise ValueError("Correction manifest does not match the local generator and dataset")
    rows = read(OUT / "train.json")
    if not isinstance(rows, list) or len(rows) != TOTAL:
        raise ValueError("Unexpected correction row count")
    tok = Tokenizer.from_file(str(SOURCE / "tokenizer.json"))
    encoded = [encode_example(tok, row, FULL.context) for row in rows]
    random.Random(SEED).shuffle(encoded)
    fingerprint = dict(source=PINS, train=train_hash, manifest=digest(OUT / "manifest.json"),
                       seed=SEED, accum=ACCUM, lr=LR, total=TOTAL, workers=DATA_WORKERS,
                       threads=CPU_THREADS, torch=str(torch.__version__),
                       code={name: digest(Path(__file__).with_name(name)) for name in
                             ("corrective_train.py", "pilot.py", "train.py", "workers.py", "model.py")})
    return tok, encoded, fingerprint


def initial(fingerprint, baseline):
    return dict(fingerprint=fingerprint, cursor=0, steps=0, total=TOTAL, sft_tokens=0,
                loss=None, best_cursor=0, worse=0, evaluations=[dict(cursor=0, **baseline)])


def score(report):
    return report["by_kind"]["action"]["correct"], report["exact"]


def record(state, report):
    best = next(r for r in state["evaluations"] if r["cursor"] == state["best_cursor"])
    state["evaluations"].append(dict(report, cursor=state["cursor"]))
    if score(report) > score(best):
        state["best_cursor"] = state["cursor"]
    state["worse"] = state["worse"] + 1 if score(report) < score(best) else 0


def best_file(state):
    cursor = state["best_cursor"]
    return OUT / f"checkpoint-{cursor}.pt" if cursor else SOURCE / "epoch-1.pt"


def validate_resume(state, fingerprint, baseline):
    pos = state["cursor"]
    if (state["fingerprint"] != fingerprint or not 0 <= pos <= TOTAL or pos != state["steps"] * ACCUM
            or [r["cursor"] for r in state["evaluations"]] != list(range(0, pos+1, VALIDATE))
            or state["evaluations"][0] != dict(cursor=0, **baseline)):
        raise ValueError("Incompatible correction checkpoint")
    replay = initial(fingerprint, baseline)
    for report in state["evaluations"][1:]:
        if replay["worse"] >= 2:
            raise ValueError("Checkpoint beyond early stop")
        replay["cursor"] = report["cursor"]
        record(replay, report)
    if (state["worse"] != replay["worse"] or state["best_cursor"] != replay["best_cursor"]
            or not best_file(state).is_file() or (state["worse"] >= 2 and pos != replay["cursor"])):
        raise ValueError("Inconsistent selection history")


def progress(state, status, committed):
    tmp = OUT / "progress.tmp"
    write(tmp, dict(state, status=status, committed_cursor=committed,
                    best_checkpoint=str(best_file(state)), utc=time.time()))
    # Windows readers may briefly hold the destination open.
    for retry in range(10):
        try:
            tmp.replace(OUT / "progress.json")
            return
        except PermissionError:
            if retry == 9:
                raise
            time.sleep(.05)


def train_pass(trainer, tok, encoded, valid, state):
    resume = OUT / "resume.pt"
    committed = state["cursor"]
    if not resume.exists():
        trainer.save(resume, **state)
    if state["worse"] < 2 and committed < TOTAL:
        progress(state, "running", committed)
        batches = ordered_batches(lambda i: encoded[i:i+ACCUM], committed, TOTAL,
                                  trainer.device == "cuda", False, stride=ACCUM, workers=DATA_WORKERS)
        with closing(batches):
            for batch, cursor in batches:
                if (OUT / "pause.request").exists():
                    if committed != state["cursor"]:
                        trainer.save(resume, **state)
                    progress(state, "paused", state["cursor"])
                    return
                result = trainer.step(batch)
                state.update(cursor=cursor, steps=cursor // ACCUM, loss=result["loss"],
                             sft_tokens=state["sft_tokens"] + result["tokens"])
                if cursor % VALIDATE == 0:
                    progress(state, "evaluating", committed)
                    record(state, evaluate(trainer.model, tok, valid, trainer.device))
                    trainer.save(OUT / f"checkpoint-{cursor}.pt", **state)
                if cursor % SAVE == 0:
                    trainer.save(resume, **state)
                    committed = cursor
                if state["worse"] >= 2:
                    break
                progress(state, "running", committed)
    progress(state, "early_stop" if state["worse"] >= 2 else "complete", committed)


def run(local_training):
    if not OUT.is_dir() or OUT.resolve() != OUTPUT.resolve() / OUT.name:
        raise ValueError("Expected a dedicated correction directory")
    tok, encoded, fingerprint = inputs()
    if not local_training:
        print("Verified local correction inputs", len(encoded), fingerprint["train"])
        return
    with exclusive(OUT):
        if (OUT / "pause.request").exists():
            print("Correction pause requested")
            return
        if not torch.cuda.is_available():
            raise ValueError("Local CUDA training environment required")
        torch.set_num_threads(CPU_THREADS)
        torch.manual_seed(SEED)
        trainer = Trainer(Model(FULL), "cuda", LR)
        fingerprint.update(device=torch.cuda.get_device_name(), precision=str(trainer.dtype))
        baseline = read(SOURCE / "valid-epoch-1.json")
        resume = OUT / "resume.pt"
        if resume.exists():
            state = trainer.load(resume)
            validate_resume(state, fingerprint, baseline)
        else:
            if (OUT / "progress.json").exists() or any(OUT.glob("checkpoint-*.pt")):
                raise ValueError("Missing correction resume checkpoint")
            # Restore only the model. The correction uses fresh AdamW moments and scaler.
            weights = torch.load(SOURCE / "epoch-1.pt", map_location="cpu", mmap=True, weights_only=True)["model"]
            trainer.model.load_state_dict(weights)
            del weights
            state = initial(fingerprint, baseline)
        train_pass(trainer, tok, encoded, read(SOURCE / "sft/valid.json"), state)
        print(read(OUT / "progress.json")["status"], state["cursor"], best_file(state))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--local-training", action="store_true")
    run(parser.parse_args().local_training)
