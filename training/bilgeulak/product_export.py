"""Pinned development export only. No signing or changes to release configuration."""
from pathlib import Path
import shutil
import torch
from tokenizers import Tokenizer
from export import ROOT, WORKER, digest, export_and_test, write
from model import FULL, Model
from pilot import read
from train import OUTPUT, count_params

BASE = read(Path(__file__).with_name("product-base.json"))
MODEL = OUTPUT / BASE["source"]
TOKENIZER = OUTPUT/"bilgeulak200m/tokenizer.json"
PRODUCT = ROOT/".cache/bilgeulak-product/v1-15000"


def load_base():
    audit = ROOT/"evidence/local/bilgeulak-v1/training/correction1-assessment-15000.json"
    for path, pin in [(MODEL, BASE["checkpointSha256"]), (TOKENIZER, BASE["tokenizerSha256"]),
                      (MODEL.parent/"manifest.json", BASE["correctionManifest"]),
                      (audit, BASE["assessmentSha256"])]:
        if digest(path) != pin:
            raise ValueError(f"Changed baseline artifact {path.name}")
    report = read(audit)
    if report["model_sha256"] != BASE["checkpointSha256"] or report["metrics"]["correct"] != 220:
        raise ValueError("Invalid selection evidence")
    data = torch.load(MODEL, map_location="cpu", weights_only=True, mmap=True)
    state = data["state"]
    if (state["cursor"] != BASE["cursor"] or state["fingerprint"]["manifest"] != BASE["correctionManifest"]
            or state["fingerprint"]["code"]["model.py"] != digest(Path(__file__).with_name("model.py"))):
        raise ValueError("Unexpected correction state")
    model = Model(FULL)
    model.load_state_dict(data["model"])
    if count_params(model) != 62_927_616:
        raise ValueError("Unexpected decoder")
    return model.eval(), Tokenizer.from_file(str(TOKENIZER))


def main():
    torch.set_num_threads(8)
    model, tokenizer = load_base()
    if digest(WORKER) != read(Path(__file__).with_name("worker.lock.json"))["sha256"]:
        raise ValueError("Unexpected native worker")
    PRODUCT.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(TOKENIZER, PRODUCT/"tokenizer.json")
    parity = export_and_test(model, tokenizer, PRODUCT)
    write(PRODUCT/"development.json", dict(base=BASE, qualified=False,
          files={p.name:digest(p) for p in PRODUCT.iterdir() if p.is_file()}))
    for name, report in parity["formats"].items():
        print(name, report["bytes"], "identical first 8", sum(x["same_generation"] for x in report["cases"]))


if __name__ == "__main__":
    main()
