"""Measure synthetic SFT steps. Read only the tokenizer and candidate lengths. Never load trained weights."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
import random
import statistics
import threading
import time

import numpy as np
import torch
from tokenizers import Tokenizer
from export import ROOT, digest
from model import FULL, Model
from train import EPOCHS, SEED, Trainer, count_params, encode_example
from workers import CPU_THREADS, DATA_WORKERS, ordered_batches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sft", choices=("sft-v2","sft-v4"), default="sft-v2")
    version = parser.parse_args().sft
    root = ROOT / ".cache/bilgeulak-training/localDec12"
    candidates = ROOT / ".cache/bilgeulak-data" / version
    tokenizer = root / "tokenizer.json"
    sample = candidates / "sft.jsonl"
    if (digest(tokenizer) != json.loads((root/"inventory.json").read_text("utf8"))["files"][tokenizer.name]
        or digest(sample) != json.loads((candidates/"inventory.json").read_text("utf8"))["sha256"]["sft"]):
        raise ValueError("Unrecognized sample or tokenizer")
    tok = Tokenizer.from_file(str(tokenizer))
    lengths = []
    for line in sample.read_text("utf8").splitlines():
        row = json.loads(line)
        if row["split"] == "train":
            x, y = encode_example(tok, row, FULL.context)
            lengths.append((len(x), y.count(-100)))
    expected = 200 if version == "sft-v2" else 100000
    if len(lengths) != expected or not torch.cuda.is_available():
        raise ValueError("Requires the complete training candidate shapes and local CUDA")

    torch.set_num_threads(CPU_THREADS)
    torch.manual_seed(SEED)
    trainer = Trainer(Model(FULL), "cuda", 0.00005)
    assert count_params(trainer.model) == 62927616
    counts = Counter()
    lock = threading.Lock()
    times = []
    for trial in range(4):
        order = lengths.copy()
        random.Random(SEED + trial).shuffle(order)
        if trial == 0:
            order = order[:32]
        else:
            order = order[:200]

        def batch(i):
            with lock:
                counts[threading.current_thread().name] += 1
            rng = np.random.default_rng([SEED, trial, i])
            pairs = []
            for n, masked in order[i:i+4]:
                ids = rng.integers(2, FULL.vocab, n+1).tolist()
                pairs.append((ids[:-1], [-100]*masked + ids[masked+1:]))
            return pairs

        torch.cuda.synchronize()
        start = time.perf_counter()
        for prepared, cursor in ordered_batches(batch, 0, len(order), True, False, stride=4):
            trainer.step(prepared)
        torch.cuda.synchronize()
        assert cursor == len(order)
        if trial:
            times.append(time.perf_counter()-start)
    assert len(counts)==DATA_WORKERS
    rate = len(order)*len(times)/sum(times)
    print(json.dumps(dict(utc=datetime.now(timezone.utc).isoformat(), synthetic_only=True,
                          trained_weights_loaded=False, checkpoint_saved=False, hardware=torch.cuda.get_device_name(),
                          cpu_threads=torch.get_num_threads(), data_workers=DATA_WORKERS, batches_by_lane=dict(counts),
                          mean_tokens=statistics.mean(n for n,_ in lengths), warmup_examples=32,
                          version=version, candidate_sha256=digest(sample), population=len(lengths),
                          timed_examples_per_trial=len(order), trial_seconds=times, examples_per_second=rate,
                          sft_minutes={n:n*EPOCHS/rate/60 for n in (20000,100000)}), indent=2))


if __name__ == "__main__":
    main()
