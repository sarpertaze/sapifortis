"""Resume the reviewed local 200M plan. Without --local-training, inspect only."""
import argparse
import json
from pathlib import Path
import pickle
import subprocess

import torch

import pilot
import plan_200m as plan
from export import digest
from pilot import read


def preflight(args):
    if not args.run.isalnum() or args.run.casefold() in {"localdec12", "localdec12w8", "smoke", "headers"}:
        raise ValueError("Use a separate reviewed run")
    if plan.EPOCHS != 3 or plan.DATA_WORKERS != 8:
        raise ValueError("Unexpected SFT or worker configuration")
    if not args.manifest or not args.sft_manifest:
        raise ValueError("Supply both reviewed exports with --manifest and --sft-manifest")
    for path, kind in ((args.manifest, "corpus"), (args.sft_manifest, "sft")):
        plan.reviewed(path, kind)
        if read(path).get("scope") == "local_pretraining_only":
            raise ValueError("Local pretraining selection cannot enter the supervised plan")
    counts = plan.verify(args.manifest, args.sft_manifest)[1]
    if counts.get("sft_train") != plan.SFT_ROWS:
        raise ValueError("Expected 100,000 reviewed SFT training records")
    return counts


def checkpoint(path):
    # Inspect metadata without allocating a model, optimizer or CUDA context.
    return torch.load(path, map_location="cpu", weights_only=True, mmap=True)["state"]


def final_result(out, state):
    report = read(out / "research-only.json")
    if report["qualified"] is not False or report["state"] != state:
        raise ValueError("Research export does not match the final checkpoint")
    required = {"resume.pt", "test-results.json", "model.safetensors", "parity.json",
                "F16.gguf", "Q8_0.gguf", "Q5_K_M.gguf", "Q4_K_M.gguf"}
    for name in required:
        if report["files"].get(name) != digest(out / name):
            raise ValueError("Missing or changed final artifact: " + name)
    return "complete"


def next_stage(args, counts):
    out = plan.OUTPUT / args.run
    if out.is_symlink() or out.resolve().parent != plan.OUTPUT.resolve():
        raise ValueError("Unsafe experiment path")
    if not out.exists():
        return "prepare"
    if (out / "pause.request").exists():
        return "paused"
    if not (out / "inventory.json").is_file():
        raise ValueError("Incomplete preparation, refusing to replace the run")
    attached = (out / "sft").exists()
    inventory = plan.check_inventory(args.manifest, out, args.sft_manifest, attached)
    if inventory["tokens"] - 1 < plan.BUDGETS[-1]:
        raise ValueError(f"Insufficient positions for one pass, short by {plan.BUDGETS[-1]+1-inventory['tokens']}")
    milestones = {out / f"pretrained-{n}.json" for n in plan.BUDGETS}
    present = set(out.glob("pretrained-*.json"))
    epochs = set(out.glob("epoch-*.pt"))
    validations = set(out.glob("valid-epoch-*.json"))
    final = (out / "research-only.json").exists()
    resume = out / "resume.pt"
    if not resume.exists():
        if (present or attached or epochs or validations or final or (out / "steps.jsonl").exists()
                or (out / "test-results.json").exists()):
            raise ValueError("Missing checkpoint, refusing to restart")
        return str(plan.BUDGETS[0])

    state = checkpoint(resume)
    fp = state["fingerprint"]
    if fp["inventory"] != digest(out / "inventory.json") or present - milestones:
        raise ValueError("Checkpoint or milestone belongs to a different run")
    previous = 0
    for n in plan.BUDGETS:
        marker = out / f"pretrained-{n}.json"
        if marker not in present:
            break
        saved = read(marker)
        if (saved["stage_completed"] != n or saved["pretrain"] != n or saved["fingerprint"] != fp
                or saved["coverage"] != pilot.coverage(inventory["tokens"], n, 1)):
            raise ValueError("Inconsistent pretraining milestone")
        present.remove(marker)
        previous = n
    if present or state["pretrain"] < previous:
        raise ValueError("Non-contiguous or stale pretraining checkpoints")
    # pilot saves resume.pt before writing its milestone JSON. Only replay that
    # same stage to let the pilot repair the marker after an interruption.
    missing = next((n for n in plan.BUDGETS if n > previous), None)
    if missing and state.get("stage_completed") == state["pretrain"] == missing:
        if (attached or epochs or validations or final or (out / "test-results.json").exists()
                or state.get("sft") or state["epoch"] or state["cursor"] or state["sft_tokens"]
                or state["coverage"] != pilot.coverage(inventory["tokens"], missing, 1)):
            raise ValueError("Inconsistent checkpoint for missing milestone")
        return str(missing)
    if state.get("stage_completed") is not None and (not previous or state["stage_completed"] != previous
                                                     or state["pretrain"] != previous):
        raise ValueError("Missing or stale milestone record")
    if previous != plan.BUDGETS[-1]:
        if attached or epochs or validations or final or (out / "test-results.json").exists():
            raise ValueError("Supervised artifacts before 200M")
        target = missing
        pilot.check_resume(state, fp, None, 0, "pretrain", target)
        if state["coverage"] != pilot.coverage(inventory["tokens"], state.get("stage_completed") or target, 1):
            raise ValueError("Unexpected corpus coverage")
        return str(target)
    if state.get("stage_completed") != previous:
        raise ValueError("Checkpoint not committed at 200M")
    if not attached:
        if state.get("sft") or epochs or validations or final or (out / "test-results.json").exists():
            raise ValueError("Missing frozen SFT data")
        return "attach-sft"
    sft = out / "sft/inventory.json"
    if read(sft)["counts"] != counts:
        raise ValueError("Supervised split counts changed")
    pilot.check_resume(state, fp, digest(sft), plan.SFT_ROWS, "sft", None)
    completed = range(1, state["epoch"] + 1)
    if (epochs != {out / f"epoch-{i}.pt" for i in completed}
            or validations != {out / f"valid-epoch-{i}.json" for i in completed}):
        raise ValueError("Incomplete epoch checkpoint or validation")
    for i in completed:
        if read(out / f"valid-epoch-{i}.json")["count"] != counts["sft_valid"]:
            raise ValueError("Unexpected validation size")
    if state["epoch"] < plan.EPOCHS:
        if final or (out / "test-results.json").exists():
            raise ValueError("Final artifacts before SFT completion")
        return "sft"
    if checkpoint(out / f"epoch-{plan.EPOCHS}.pt") != state:
        raise ValueError("Final epoch and resume checkpoint disagree")
    return final_result(out, state) if final else "evaluate"


def coordinate(args):
    def binding():
        return digest(args.manifest), digest(args.sft_manifest)
    pinned = binding() if args.manifest and args.sft_manifest else None
    counts = preflight(args)
    last = None
    while True:
        if binding() != pinned:
            raise ValueError("Review changed during this run")
        stage = next_stage(args, counts)
        if stage == last:
            raise ValueError("Stage returned without a committed result")
        print(json.dumps(dict(run=args.run, next_stage=stage, reviewed=counts,
                              local_training=args.local_training)), flush=True)
        if not args.local_training or stage in {"paused", "complete"}:
            return stage
        plan.run(argparse.Namespace(**vars(args), stage=stage))
        last = stage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", default="bilgeulak200m")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--sft-manifest", type=Path)
    parser.add_argument("--local-training", action="store_true")
    args = parser.parse_args()
    try:
        coordinate(args)
    except (ValueError, OSError, KeyError, TypeError, RuntimeError, EOFError, pickle.UnpicklingError,
            subprocess.SubprocessError) as error:
        print(json.dumps(dict(run=args.run, status="blocked", reason=str(error))))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
