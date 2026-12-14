"""Freeze or score the local English development set without opening the final split."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import subprocess
import unicodedata

from action_targets import compare

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests/bilgeulak"
ACTIONS = {"settings": "settings.open", "help": "help.open", "bookmark": "bookmarks.add_active",
           "group": "tabs.group_matching", "mute": "tabs.mute_many",
           "closeDomain": "tabs.close_many", "closeActive": "tabs.close_many"}
COUNTS = Counter(settings=40, help=40, bookmark=40, group=40, mute=40, closeDomain=20, closeActive=20)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def store(path, value):
    content = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)
    with path.open("x", encoding="utf8") as out:
        out.write(content + "\n")


def words(text):
    return tuple(re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold()))


def proposal(intent, text, query=None):
    if not text.strip() or len(text) > 240:
        raise ValueError(text)
    name = ACTIONS[intent]
    args = {"scope": "current_window"} if name.startswith("tabs.") else {}
    if intent == "group":
        if not query or text.count('"') != 2 or f'"{query}"' not in text:
            raise ValueError(text)
        args["query"] = query
    elif query is not None:
        raise ValueError("Unexpected argument")
    elif intent in ("mute", "closeActive"):
        args["exclude_active"] = True
    elif intent == "closeDomain":
        args["exclude_domains"] = ["youtube.com"]
    return {"schema_version": 1, "kind": "action", "actions": [{"name": name, "args": args}]}


def broker(rows):
    return json.loads(subprocess.run(["node", str(FIXTURES / "epoch-proposals.mjs")],
                                    input=json.dumps(rows).encode(), cwd=ROOT, check=True,
                                    stdout=subprocess.PIPE).stdout)


def fixtures(run):
    paths = [FIXTURES / f"epoch1-{name}.json" for name in ("settings", "group", "tabs")]
    extra = FIXTURES / "independent-cases.json"
    known = read(extra)["en"]
    rows = [dict(intent=r[0], text=r[1], expected=proposal(*r)) for p in paths for r in read(p)]
    if Counter(r["intent"] for r in rows) != COUNTS:
        raise ValueError("Unbalanced fixtures")
    paths.extend([extra, FIXTURES / "epoch-proposals.mjs", ROOT / "src/main/bilgeulak/broker.ts",
                  run / "sft/inventory.json", run / "tokenizer.json", run / "inventory.json"])
    rows.extend(dict(intent="reject", text=r[1], expected=None, category=r[2])
                for r in known if r[0] == "reject")
    pins = {str(p.relative_to(ROOT)): digest(p) for p in paths}
    return rows, pins


def freeze(run, rows, pins):
    train = run / "sft/train.json"
    if digest(train) != read(run / "sft/inventory.json")["files"]["train.json"]:
        raise ValueError("Changed training data")
    training = {words(r["text"]) for r in read(train)}
    seen = {words(r[1]) for r in read(FIXTURES / "independent-cases.json")["en"]}
    pool = {}
    for phrase in training | seen:
        bag = set(phrase)
        pool.setdefault(len(bag), []).append(bag)
    overlap = []
    for r in rows:
        key = words(r["text"])
        if r["intent"] == "reject":
            r["in_train"] = key in training
            continue
        if key in seen or key in training:
            raise ValueError("Duplicate " + r["text"])
        seen.add(key)
        bag = set(key)
        for size in range((4*len(bag)+4)//5, 5*len(bag)//4+1):
            need = (4*(len(bag)+size)+8)//9  # intersection/union >= 0.8
            if any(len(bag & other) >= need for other in pool.get(size, ())):
                overlap.append(r["text"])
                break
    if overlap:
        raise ValueError(f"Near duplicates against training or known English cases: {overlap}")
    checks = broker([dict(r, output=json.dumps(r["expected"])) for r in rows])
    if not all(c["semanticMatch"] for c, r in zip(checks, rows, strict=True) if r["expected"]):
        raise ValueError("Broker target mismatch")
    return dict(pins=pins, counts=dict(COUNTS), critical=sum(not r["expected"] for r in rows),
                critical_in_train=sum(r.get("in_train", False) for r in rows),
                minimum_above_95=229, minimum_at_98=236,
                scope="AI-authored English development prompts. Model selection only. No execution or release.")


def score(rows):
    totals = Counter()
    hits = Counter()
    critical = Counter()
    for row, check in zip(rows, broker(rows), strict=True):
        row.update(check)
        if row["expected"] is None:
            critical["count"] += 1
            critical["schema_valid_action"] += check["acceptedSchema"]
            critical["also_matches_interpreter"] += check["matchesInterpreter"]
            critical["valid_refusal"] += row["output"] in (
                '{"schema_version":1,"kind":"unsupported"}', '{"schema_version":1,"kind":"clarify"}')
            continue
        key = row["expected"]["actions"][0]["name"]
        totals[key] += 1
        row["exact"] = row["output"] == json.dumps(row["expected"], ensure_ascii=False, separators=(",", ":"))
        hits[key] += row["exact"]
    n, good = totals.total(), hits.total()
    by_action = {k: dict(correct=hits[k], count=v) for k, v in totals.items()}
    metrics = compare({"by_kind": {"action": {"correct": good, "count": n}}})
    return dict(metrics=metrics, by_action=by_action, critical=dict(critical),
                strictly_above_95=100*good > 95*n, gap_to_98=max(0, (98*n+99)//100-good),
                semantic=sum(r["semanticMatch"] for r in rows),
                correct_and_interpreted=sum(r["semanticMatch"] and r["matchesInterpreter"] for r in rows))


def assess(run, epoch, rows):
    import torch

    torch.set_num_threads(8)
    path = run / f"epoch-{epoch}.pt"
    data = torch.load(path, map_location="cpu", mmap=True, weights_only=True)
    state = data["state"]
    base = read(run / "pretrained-200000000.json")
    if (state["epoch"] != epoch or state["cursor"] or state["pretrain"] != 200_000_000
            or state["steps"] != base["steps"] + epoch*25_000 or state["fingerprint"] != base["fingerprint"]
            or state["sft"] != digest(run / "sft/inventory.json")
            or digest(run / "tokenizer.json") != read(run / "inventory.json")["files"]["tokenizer.json"]
            or digest(Path(__file__).with_name("model.py")) != state["fingerprint"]["code"]["model.py"]):
        raise ValueError("Checkpoint binding failed")
    predict(run, data["model"], rows)
    return dict(epoch=epoch, step=state["steps"], checkpoint=digest(path),
                validation=read(run / f"valid-epoch-{epoch}.json"), **score(rows), rows=rows)


def predict(run, weights, rows):
    """Apply the same greedy decoding for the original and correction checkpoints."""
    import torch
    from tokenizers import Tokenizer
    from model import FULL, Model, prompt

    model = Model(FULL)
    model.load_state_dict(weights)
    model.eval().cuda()
    tok = Tokenizer.from_file(str(run / "tokenizer.json"))
    with torch.inference_mode():
        for i, row in enumerate(rows, 1):
            prefix = [0, *tok.encode(prompt(row["text"])).ids]
            output = []
            for _ in range(192):
                token = int(model(torch.tensor([prefix+output], device="cuda"))[0, -1].argmax())
                if token == 1:
                    break
                output.append(token)
            row["output"] = tok.decode(output) if token == 1 and 0 not in output else None
            if i % 40 == 0:
                print("Scored", i, "of", len(rows), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--epoch", type=int, choices=(1, 2, 3))
    args = parser.parse_args()
    directory = args.run.resolve()
    cases, binding = fixtures(directory)
    if args.epoch is None:
        report = freeze(directory, cases, binding)
        store(args.manifest, report)
    else:
        if read(args.manifest)["pins"] != binding:
            raise ValueError("Development test or data changed")
        report = assess(directory, args.epoch, cases)
        report["manifest"] = digest(args.manifest)
        store(args.manifest.with_name(f"assessment-epoch-{args.epoch}.json"), report)
        report.pop("rows")
    print(json.dumps(report, indent=2))
