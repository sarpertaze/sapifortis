"""Bounded synthetic hardware probe. No weights are saved or promoted."""
from datetime import datetime, timezone
import argparse
import json
import time
import threading
from collections import Counter
import numpy as np
import torch
from model import FULL, Model
from train import SEED, Trainer, count_params
from pilot import pretrain_batch
from workers import CPU_THREADS, DATA_WORKERS, ordered_batches


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--device", choices=["cpu","cuda"], default="cpu")
    args.add_argument("--length", type=int, choices=[512,1024,2048], default=512)
    args.add_argument("--accum", type=int, choices=[1,4,16], default=1)
    args.add_argument("--steps", type=int, choices=[4,8,16,32,64], default=4)
    args.add_argument("--cpu-threads", type=int, choices=[4,8,12], default=CPU_THREADS)
    args.add_argument("--serial", action="store_true", help="Prepare batches on the main thread")
    args = args.parse_args()
    if args.device == 'cuda' and not torch.cuda.is_available():
        raise SystemExit("Local CUDA runtime unavailable")
    torch.set_num_threads(args.cpu_threads)
    torch.manual_seed(SEED)
    trainer = Trainer(Model(FULL), args.device, 3e-4)
    params = count_params(trainer.model)
    assert params == 62927616
    records = []
    batch_size = args.accum * args.length
    budget = args.steps * batch_size
    stream = np.random.default_rng(SEED).integers(2, FULL.vocab, size=budget+1, dtype=np.uint16)
    producers = Counter()
    lock = threading.Lock()
    def rows(pos):
        with lock:
            producers[threading.current_thread().name] += 1
        return pretrain_batch(stream, pos, budget, args.length, args.accum)
    batches = (((rows(pos), pos+batch_size) for pos in range(0,budget,batch_size)) if args.serial
               else ordered_batches(rows, 0, budget, args.device=="cuda", True, stride=batch_size,
                                    capacity=len(stream)-1, length=args.length))
    start = time.perf_counter()
    for index, (batch, cursor) in enumerate(batches):
        result = trainer.step(batch)
        if args.device == 'cuda':
            torch.cuda.synchronize()
        end = time.perf_counter()
        seconds = end-start
        start = end
        assert cursor == (index+1)*batch_size and result["tokens"] == batch_size
        records.append(dict(warmup=index==0,seconds=seconds,**result))
    assert len(records) == args.steps
    assert len(producers) == (1 if args.serial else min(DATA_WORKERS, args.steps))
    print(json.dumps(dict(utc=datetime.now(timezone.utc).isoformat(),
        purpose="hardware only, random IDs, no checkpoint",device=args.device,threads=torch.get_num_threads(),
        data_workers=0 if args.serial else DATA_WORKERS, batches_by_thread=dict(producers),
        pytorch=str(torch.__version__),parameters=params,steps=records,
        length=args.length, accumulation=args.accum, cpu_prefetch=not args.serial,
        hardware=torch.cuda.get_device_name() if args.device=="cuda" else "cpu",
        precision=str(trainer.dtype) if args.device=="cuda" else "fp32",
        tokens_per_second=(args.steps-1)*batch_size/sum(r["seconds"] for r in records[1:]),
        peak_gpu_reserved_bytes=torch.cuda.max_memory_reserved() if args.device=="cuda" else None,
        peak_gpu_bytes=torch.cuda.max_memory_allocated() if args.device=="cuda" else None),indent=2))


if __name__=="__main__":
    main()
