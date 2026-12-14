"""Report progress from the local attempt log. No GPU allocation or pickle load."""
from pathlib import Path
from datetime import datetime, timezone
import argparse
import math
import json


def status(run):
    base=Path(__file__).resolve().parents[2]/".cache/bilgeulak-training"
    if not run.isalnum() or (base/run).resolve().parent!=base.resolve():
        raise ValueError("Expected local run ID")
    folder=base/run
    def read(name):
        return json.loads((folder/name).read_text(encoding="utf-8-sig"))
    def lines(name):
        with (folder/name).open(encoding="utf8") as fp:
            for line in fp:
                if line.endswith("\n"):
                    yield json.loads(line)
    start=read("launch.json")
    attempt=list(lines("attempts.jsonl"))[-1]
    data=[r for r in lines("steps.jsonl") if r["attempt"]==attempt["attempt"] and r["phase"]=="pretrain"]
    for i,r in enumerate(data,attempt["committed_steps"]+1):
        if r["step"]!=i or not math.isfinite(r["loss"]):
            raise ValueError("Invalid progress log")
    target=start["target"]
    tokens=attempt["pretrain"]+sum(r["tokens"] for r in data)
    now=datetime.now(timezone.utc).timestamp()
    tail=data[-51:]
    age=now-(tail[-1]["utc"] if tail else attempt["utc"])
    speed=(sum(r["tokens"] for r in tail[1:])/(tail[-1]["utc"]-tail[0]["utc"])) if len(tail)>1 else None
    finished=folder/f"pretrained-{target}.json"
    if finished.exists() and read(finished.name)["stage_completed"]==target:
        state="complete"
    elif (folder/"pause.request").exists():
        state="pause_requested"
    elif age>45:
        state="no_recent_steps"
    else:
        state="recent_steps" if tail else "starting"
    return dict(status=state,step=tail[-1]["step"] if tail else attempt["committed_steps"],
                last_step_age_seconds=round(age,2),tokens=tokens,target=target,
                percent=round(100*tokens/target,3),recent_tokens_per_second=round(speed) if speed else None,
                estimated_remaining_minutes=round((target-tokens)/speed/60,2) if speed and state=="recent_steps" else None,
                last_training_loss=tail[-1]["loss"] if tail else None,
                checkpoint_bytes=(folder/"resume.pt").stat().st_size if (folder/"resume.pt").exists() else None)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--run",default="localDec12")
    print(json.dumps(status(parser.parse_args().run),indent=2))
