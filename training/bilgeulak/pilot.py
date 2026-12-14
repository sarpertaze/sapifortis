"""Explicit local training mode. Training artifacts always stay outside release directories."""
import argparse
import json
import os
import random
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import numpy as np
import torch
from tokenizers import Tokenizer

from dataset import attach_sft, check_inventory, prepare, verify
from export import ROOT, digest, export_and_test, write
from model import FULL, Model, compact, prompt
from workers import CPU_THREADS, DATA_WORKERS, ordered_batches, spans
from train import EPOCHS, OUTPUT, SEED, Trainer, count_params, encode_example, tokenizer_for

BUDGETS = (50_000_000, 100_000_000, 200_000_000, 500_000_000, 1_000_000_000, 1_500_000_000)


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


@contextmanager
def exclusive(out):
    # OS-owned lock is released on process termination, even after a power interruption.
    with (out / ".writer.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError("Cannot obtain exclusive experiment access") from error
        yield


def pretrain_batch(data, offset, budget, length, accum):
    rows = []
    for p, n in spans(len(data)-1, offset, budget, length, accum):
        ids = data[p:p+n+1].tolist()
        rows.append((ids[:-1], ids[1:]))
    return rows


def coverage(tokens, budget, max_passes):
    capacity = tokens - 1
    if capacity < 1 or max_passes < 1 or budget is None or budget <= 0 or budget > capacity * max_passes:
        raise ValueError(f"Token budget exceeds {capacity} supervised positions x {max_passes} approved passes")
    return dict(corpus_tokens=tokens, positions=capacity, requested=budget, max_passes=max_passes,
                full_passes=budget // capacity, remainder=budget % capacity,
                repeated_positions=max(0, budget-capacity))


def validate_plan_stage(state, operation, tokens):
    done = state.get("stage_completed")
    position = state["pretrain"]
    if operation != "pretrain":
        if done != BUDGETS[2] or position != done:
            raise ValueError("The 200M checkpoint is required")
        return
    index = BUDGETS[:3].index(tokens)
    previous = BUDGETS[index-1] if index else 0
    if done:
        if position != done or done not in (previous, tokens):
            raise ValueError("Wrong cumulative checkpoint")
    elif not (previous <= position < tokens) or (index and state.get("coverage",{}).get("requested") != tokens):
        raise ValueError("Wrong interrupted checkpoint")


def save_marker(path, state):
    if path.exists():
        if read(path) != state:
            raise ValueError("Conflicting milestone")
        return
    temporary = path.with_suffix("."+uuid4().hex+".tmp")
    write(temporary, state)
    temporary.replace(path)


def check_resume(state, fingerprint, supervised, count, operation, tokens):
    if state["fingerprint"] != fingerprint:
        raise ValueError("Resume configuration changed")
    for key in ("pretrain", "epoch", "cursor", "steps", "sft_tokens"):
        if type(state[key]) is not int or state[key] < 0:
            raise ValueError("Invalid checkpoint cursor")
    if state["epoch"] > EPOCHS or state["cursor"] > count or (state["epoch"] == EPOCHS and state["cursor"]):
        raise ValueError("Invalid SFT cursor")
    if state.get("sft") is not None and state["sft"] != supervised:
        raise ValueError("Supervised split changed")
    if operation == "pretrain":
        if state.get("coverage") and not state.get("stage_completed") and (
            state["coverage"]["requested"] != tokens
        ):
            raise ValueError("Resume the interrupted token budget first")
        if (tokens is None or state.get("sft") or state["epoch"] or state["cursor"] or state["sft_tokens"]
                or tokens <= state["pretrain"]):
            raise ValueError("Specify a higher cumulative budget, prior to SFT")
    elif state["pretrain"] not in BUDGETS or state.get("stage_completed") != state["pretrain"]:
        raise ValueError("Complete the current pretraining budget before SFT")
    elif not supervised or ((state["cursor"] or state["epoch"]) and not state.get("sft")):
        raise ValueError("Missing supervised provenance")


@torch.no_grad()
def evaluate(model, tok, records, device):
    model.eval()
    matches = 0
    valid_json = 0
    by_kind = {}
    for row in records:
        prefix = [0, *tok.encode(prompt(row["text"], row.get("context"))).ids]
        output = []
        for _ in range(192):
            y = model(torch.tensor([prefix+output], device=device))[0, -1]
            i = int(y.argmax())
            if i == 1:
                break
            output.append(i)
        kind = row["target"]["kind"]
        counter = by_kind.setdefault(kind, {"correct": 0, "count": 0})
        counter["count"] += 1
        if i == 1 and 0 not in output:
            try:
                text = tok.decode(output)
                obj = json.loads(text)
                valid_json += 1
                # Exact serialized comparison also rejects duplicates, extra keys and bool/int coercion.
                if text == compact(row["target"]):
                    matches += 1
                    counter["correct"] += 1
            except ValueError:
                pass
    model.train()
    return dict(exact=matches, count=len(records), valid_json=valid_json, by_kind=by_kind)


def run(args):
    out = OUTPUT / args.run
    if not args.run.isalnum() or args.run.lower() in ("smoke", "headers"):
        raise ValueError("Choose a dedicated alphanumeric experiment id")
    if read(args.manifest).get("scope") == "local_pretraining_only":
        if args.operation not in ("verify", "prepare", "pretrain") or args.sft_manifest:
            raise ValueError("Local pretraining data cannot be used to attach SFT or export a model")
        if args.tokens and args.tokens > BUDGETS[0]:
            raise ValueError("Local research is limited to the first pilot budget")
    if args.operation == "verify":
        print(verify(args.manifest, args.sft_manifest)[1])
        return
    if args.operation == "prepare":
        out.mkdir(parents=True, exist_ok=False)
    if not out.is_dir() or out.resolve().parent != OUTPUT.resolve():
        raise ValueError("Unknown or unsafe experiment directory")
    with exclusive(out):
        run_locked(args, out)


def run_locked(args, out):
    if args.operation == "prepare":
        prepare(args.manifest, out, tokenizer_for, encode_example, args.sft_manifest)
        print(read(out / "inventory.json"))
        return
    if args.operation == "attach-sft":
        attach_sft(args.manifest, out, encode_example, args.sft_manifest)
        return
    need_sft = args.operation in ("sft", "evaluate")
    _, reviewed_counts = verify(args.manifest, args.sft_manifest)
    has_sft = "sft_train" in reviewed_counts
    if need_sft and not has_sft:
        raise ValueError("Supply the attached SFT review with --sft-manifest")
    info = check_inventory(args.manifest, out, args.sft_manifest, has_sft)
    stage = out / "sft"
    supervised = digest(stage / "inventory.json") if need_sft else None
    if has_sft and reviewed_counts != read(stage / "inventory.json")["counts"]:
        raise ValueError("Reviewed SFT split counts changed")
    count = reviewed_counts["sft_train"] if need_sft else 0
    if not need_sft:
        if args.first_pass:
            if args.max_corpus_passes != 1 or args.tokens is not None:
                raise ValueError("The first-pass checkpoint never repeats input")
            args.tokens = min(info["tokens"]-1, BUDGETS[0])
        budget = coverage(info["tokens"], args.tokens, args.max_corpus_passes)
        print(budget)
    proof = OUTPUT / args.proof
    if not args.proof.isalnum():
        raise ValueError("Invalid smoke id")
    hashes = read(proof / "hashes.json")
    for name in ("training.json", "parity.json", "model.safetensors", "F16.gguf", "Q4_K_M.gguf"):
        if hashes.get(name) != digest(proof / name):
            raise ValueError("Missing or changed smoke artifact")
    from export import WORKER, RUNTIME
    parity = read(proof / "parity.json")
    if (parity["worker_sha256"] != digest(WORKER) or parity["runtime_sha256"] != digest(RUNTIME / "llama.dll")
        or any(len(parity["formats"][key]["cases"]) < 6 or
               not all(c["passed"] for c in parity["formats"][key]["cases"]) for key in ("F16", "Q4_K_M"))):
        raise ValueError("Re-run smoke for the current native build")
    if not args.local_training:
        raise ValueError("Explicit --local-training is required")
    if args.device == "cuda" and not torch.cuda.is_available():
        raise ValueError("Install a separately verified CUDA build locally or explicitly request --device cpu")
    torch.manual_seed(SEED)
    torch.set_num_threads(args.cpu_threads)
    tok = Tokenizer.from_file(str(out / "tokenizer.json"))
    stream = np.memmap(out / "tokens.bin", dtype="<u2", mode="r")
    trainer = Trainer(Model(FULL), args.device, 0.0003)
    if count_params(trainer.model) != 62927616:
        raise ValueError("Unexpected shape")
    fingerprint = dict(inventory=digest(out / "inventory.json"), device=args.device, seed=SEED,
                       gpu=torch.cuda.get_device_name() if args.device == "cuda" else None,
                       data_workers=DATA_WORKERS, cpu_threads=torch.get_num_threads(),
                       seq=args.length, accumulation=args.accum, torch=str(torch.__version__),
                       model=FULL.hf(), sft_epochs=EPOCHS, precision=str(trainer.dtype) if args.device=="cuda" else "fp32",
                       code={name: digest(Path(__file__).with_name(name)) for name in
                             ("model.py", "train.py", "pilot.py", "dataset.py", "workers.py")})
    checkpoint = out / "resume.pt"
    log = out / "steps.jsonl"
    state = dict(fingerprint=fingerprint, pretrain=0, epoch=0, cursor=0, steps=0, sft_tokens=0)
    if checkpoint.exists():
        state = trainer.load(checkpoint)
    elif need_sft or log.exists() or any(out.glob("epoch-*.pt")) or any(out.glob("pretrained-*.json")):
        raise ValueError("Missing pretraining checkpoint. Refusing to reset an experiment")
    if args.plan_200m:
        validate_plan_stage(state, args.operation, args.tokens)
        if args.operation == "pretrain" and state.get("stage_completed") == args.tokens:
            if (state["fingerprint"] != fingerprint or state.get("sft") or state.get("coverage") != budget
                    or any(state[key] != 0 for key in ("epoch","cursor","sft_tokens"))):
                raise ValueError("Cannot reconstruct milestone")
            save_marker(out / f'pretrained-{args.tokens}.json', state)
            return
    check_resume(state, fingerprint, supervised, count, args.operation, args.tokens)
    attempt = uuid4().hex
    with (out / "attempts.jsonl").open("a", encoding="utf8") as log_entry:
        log_entry.write(compact(dict(attempt=attempt, restored_from=state.get("attempt"),
            data_workers=DATA_WORKERS, cpu_threads=torch.get_num_threads(),
            committed_steps=state["steps"], pretrain=state["pretrain"], epoch=state["epoch"],
            cursor=state["cursor"], phase=args.operation, utc=time.time())) + "\n")

    def step(rows, phase):
        start = time.perf_counter()
        result = trainer.step(rows)
        state["steps"] += 1
        stats = dict(attempt=attempt, step=state["steps"], phase=phase, **result, padding_tokens=0,
                     seconds=time.perf_counter()-start, utc=time.time(),
                     peak_vram=torch.cuda.max_memory_allocated() if args.device == "cuda" else None)
        with log.open("a", encoding="utf8") as f:
            f.write(compact(stats) + "\n")
        return result["tokens"]

    def save():
        state["attempt"] = attempt
        trainer.save(checkpoint, **state)

    if args.operation == "pretrain":
        state["coverage"] = budget
        state["stage_completed"] = None
        save()
        def next_rows(pos):
            return pretrain_batch(stream, pos, args.tokens, args.length, args.accum)
        for batch, cursor in ordered_batches(
                next_rows, state["pretrain"], args.tokens, args.device == "cuda", True,
                stride=args.length * args.accum, capacity=len(stream)-1, length=args.length):
            step(batch, "pretrain")
            state["pretrain"] = cursor
            if (state["steps"] == 8 or state["steps"] % 250 == 0) and cursor < args.tokens:
                save()
            if cursor < args.tokens and (out / "pause.request").is_file():
                save()
                print("Paused at checkpoint", cursor, flush=True)
                return
        state["stage_completed"] = args.tokens
        save()
        save_marker(out / f'pretrained-{args.tokens}.json', state)
        if has_sft:
            check_inventory(args.manifest, out, args.sft_manifest, True)
            write(out / f'valid-{args.tokens}.json', evaluate(trainer.model, tok, read(stage / "valid.json"), args.device))
        return
    if args.operation == "sft":
        state["sft"] = supervised
        for group in trainer.optim.param_groups:
            group["lr"] = 0.00005
        rows = read(stage / "train.json")
        save()
        while state["epoch"] < EPOCHS:
            epoch = state["epoch"] + 1
            order = list(range(len(rows)))
            random.Random(SEED + epoch).shuffle(order)
            def examples(begin):
                return [encode_example(tok, rows[j], FULL.context) for j in order[begin:begin+args.accum]]
            for batch, cursor in ordered_batches(
                    examples, state["cursor"], len(order), args.device == "cuda", False, stride=args.accum):
                state["sft_tokens"] += step(batch, f"sft-{epoch}")
                state["cursor"] = cursor
                if cursor < len(order) and (out / "pause.request").is_file():
                    save()
                    print("Paused at SFT checkpoint", epoch, cursor, flush=True)
                    return
                if state["steps"] % 250 == 0:
                    save()
            state.update(epoch=epoch, cursor=0)
            trainer.save(out / f"epoch-{epoch}.pt", **state)
            save()
            write(out / f"valid-epoch-{epoch}.json",
                  evaluate(trainer.model, tok, read(stage / "valid.json"), args.device))
            if (out / "pause.request").is_file():
                return
        return
    if state["epoch"] != EPOCHS or state["cursor"] != 0:
        raise ValueError("Three complete SFT epochs are required before final evaluation")
    write(out / "test-results.json", evaluate(trainer.model, tok, read(stage / "test.json"), args.device))
    export_and_test(trainer.model.eval(), tok, out)
    write(out / "research-only.json", dict(qualified=False, state=state,
          files={p.name: digest(p) for p in out.iterdir()
                 if p.is_file() and p.name not in {"research-only.json", ".writer.lock"}}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("verify", "prepare", "attach-sft", "pretrain", "sft", "evaluate"))
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--sft-manifest", type=Path)
    parser.add_argument("--max-corpus-passes", type=int, default=1)
    parser.add_argument("--run", required=True)
    parser.add_argument("--plan-200m", action="store_true")
    parser.add_argument("--proof", default="smoke")
    parser.add_argument("--tokens", type=int, choices=BUDGETS)
    parser.add_argument("--first-pass", action="store_true",
                        help="Record a pretraining checkpoint at the end of unique input or 50M positions, whichever comes first")
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    parser.add_argument("--length", type=int, choices=(512, 1024, 2048), default=512)
    parser.add_argument("--accum", type=int, choices=(1, 2, 4, 8, 16, 32), default=16)
    parser.add_argument("--cpu-threads", type=int, choices=(4, 8, 12), default=CPU_THREADS,
                        help=f"PyTorch intra-op threads, independent of the {DATA_WORKERS} data workers")
    parser.add_argument("--local-training", action="store_true")
    run(parser.parse_args())
