"""Local-only Bilgeulak training and GGUF validation. Default run is synthetic and bounded."""
import argparse
from datetime import datetime, timezone
import json
import random
import time
from dataclasses import dataclass

import torch
from torch.nn import functional as F
from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers

from export import ROOT, digest, export_and_test, write
from model import FULL, TINY, Model, SPECIAL, compact, prompt

SEED = 621
EPOCHS = 3
OUTPUT = ROOT / ".cache/bilgeulak-training"


def smoke_data():
    examples = []
    for text, name, args in [
        ("Open settings", "settings.open", {}),
        ("Open Help Center", "help.open", {}),
        ("Bookmark this page", "bookmarks.add_active", {}),
        ('Group tabs matching "news"', "tabs.group_matching", dict(scope="current_window", query="news")),
        ("Close all tabs except YouTube", "tabs.close_many",
            dict(scope="current_window", exclude_domains=["youtube.com"])),
        ("Mute all tabs except the active tab", "tabs.mute_many", dict(scope="current_window", exclude_active=True)),
    ]:
        target = dict(schema_version=1, kind="action", actions=[dict(name=name, args=args)])
        examples.append(dict(text=text, target=target))
    examples.extend([dict(text="List saved passwords", target=dict(schema_version=1, kind="unsupported")),
                     dict(text="Close some tabs", target=dict(schema_version=1, kind="clarify"))])
    corpus = [prompt(x["text"]) + compact(x["target"]) for x in examples]
    corpus += ["Sapifortis Bilgeulak handles requests in the current window.",
               "No receipt proves a future action. Decline a request to keep your tabs open.",
               "To open the Help Center, choose Help. To find a setting, open Settings."]
    return corpus, examples


def tokenizer_for(corpus, size):
    tok = Tokenizer(models.BPE())
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    tok.train_from_iterator(iter(corpus), trainers.BpeTrainer(
        vocab_size=size, special_tokens=SPECIAL, initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=False))
    if tok.get_vocab_size() != size:
        raise ValueError("Not enough data for the vocabulary")
    return tok


def encode_example(tok, row, limit):
    a = [0] + tok.encode(prompt(row["text"], row.get("context"))).ids
    b = tok.encode(compact(row["target"])).ids + [1]
    if len(a) + len(b) - 1 > limit:
        raise ValueError("No automatic truncation of commands or conditions")
    return a + b[:-1], [-100] * (len(a)-1) + b


@dataclass
class CpuBatch:
    pairs: torch.Tensor
    lengths: list[int]
    labels: int

    @classmethod
    def prepare(cls, rows, pin=False):
        lengths = [len(x) for x, _ in rows]
        if not lengths or any(not n or n != len(ys) for n, (_, ys) in zip(lengths, rows)):
            raise ValueError("Empty or mismatched training sequences")
        # One contiguous host allocation per optimizer step. No padding or extra
        # cross-document attention is introduced by concatenating the transfers.
        pairs = torch.empty((2, sum(lengths)), dtype=torch.long, device="cpu", pin_memory=pin)
        offset = 0
        for (x, y), n in zip(rows, lengths):
            pairs[:, offset:offset+n] = torch.tensor([x, y], dtype=torch.long, device="cpu")
            offset += n
        labels = int(torch.count_nonzero(pairs[1] != -100))
        if not labels:
            raise ValueError("Missing supervised labels")
        return cls(pairs, lengths, labels)


class Trainer:
    def __init__(self, model, device, lr):
        self.model = model.to(device)
        self.device = device
        self.optim = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01, fused=device == "cuda")
        self.dtype = torch.bfloat16 if device == "cuda" and torch.cuda.is_bf16_supported() else torch.float16
        self.scaler = torch.amp.GradScaler("cuda", enabled=device == "cuda" and self.dtype == torch.float16)

    def step(self, rows):
        self.optim.zero_grad(set_to_none=True)
        batch = rows if isinstance(rows, CpuBatch) else CpuBatch.prepare(rows, self.device == "cuda")
        tensor = batch.pairs.to(self.device, non_blocking=batch.pairs.is_pinned())
        value = torch.zeros((), device=self.device, dtype=torch.float64)
        for pair in tensor.split(batch.lengths, dim=1):
            ids, targets = pair[:1], pair[1]
            with torch.autocast(device_type=self.device, enabled=self.device == "cuda", dtype=self.dtype):
                out = self.model(ids)[0]
                loss = F.cross_entropy(out, targets, reduction="sum") / batch.labels
            self.scaler.scale(loss).backward()
            value.add_(loss.detach())
        if not torch.isfinite(value):
            raise ValueError("Non-finite loss")
        self.scaler.unscale_(self.optim)
        norm = torch.nn.utils.clip_grad_norm_(self.model.parameters(), 1., error_if_nonfinite=True)
        self.scaler.step(self.optim)
        self.scaler.update()
        return dict(tokens=sum(batch.lengths), labels=batch.labels, loss=float(value), gradient_norm=float(norm))

    def save(self, file, **state):
        tmp = file.with_suffix(".tmp")
        torch.save(dict(model=self.model.state_dict(), optimizer=self.optim.state_dict(),
                        scaler=self.scaler.state_dict(), rng=torch.get_rng_state(),
                        cuda=torch.cuda.get_rng_state() if self.device == "cuda" else None, state=state), tmp)
        tmp.replace(file)

    def load(self, file):
        data = torch.load(file, map_location="cpu", weights_only=True)
        self.model.load_state_dict(data["model"])
        self.optim.load_state_dict(data["optimizer"])
        self.scaler.load_state_dict(data["scaler"])
        torch.set_rng_state(data["rng"])
        if data["cuda"] is not None:
            torch.cuda.set_rng_state(data["cuda"])
        return data["state"]


def count_params(model):
    return sum(p.numel() for p in model.parameters())


def smoke(out):
    out.mkdir(exist_ok=False, parents=True)
    with torch.device("meta"):
        full_parameters = count_params(Model(FULL))
    if full_parameters != 62927616:
        raise ValueError("Parameter count mismatch")
    corpus, train = smoke_data()
    write(out / "synthetic.json", dict(corpus=corpus, train=train))
    tok = tokenizer_for(corpus, TINY.vocab)
    tok.save(str(out / "tokenizer.json"))
    stream = [i for text in corpus for i in [0, *tok.encode(text).ids, 1]]
    stream *= 1024 // len(stream) + 2
    trainer = Trainer(Model(TINY), "cpu", 0.0004)
    info = dict(stage="synthetic_only", started=datetime.now(timezone.utc).isoformat(),
                full_parameters=full_parameters, parameters=count_params(trainer.model), seed=SEED,
                torch=str(torch.__version__), sft_epochs=EPOCHS, device="cpu", lr=0.0004,
                epochs=[], pretrain=[], precision="fp32", optimizer="AdamW", padding_tokens=0)
    start = time.perf_counter()
    for i in range(0, 1024, 128):
        batch = [(stream[i:i+128], stream[i+1:i+129])]
        if i == 512:
            trainer.save(out / "resume.pt", tokens=i)
            control = trainer.step(batch)
            resumed = Trainer(Model(TINY), "cpu", 0.0004)
            state = resumed.load(out / "resume.pt")
            actual = resumed.step(batch)
            if state != {"tokens": i} or control != actual or not all(
                torch.equal(a, b) for a, b in zip(trainer.model.parameters(), resumed.model.parameters())
            ):
                raise ValueError("Resuming changed the optimizer result")
            trainer = resumed
            info["resume_exact_at"] = i
        else:
            actual = trainer.step(batch)
        info["pretrain"].append(actual)
    for epoch in range(1, EPOCHS + 1):
        order = list(range(len(train)))
        random.Random(SEED + epoch).shuffle(order)
        steps = [trainer.step([encode_example(tok, train[i], TINY.context)]) for i in order]
        trainer.save(out / f"epoch-{epoch}.pt", epoch=epoch, cursor=len(train))
        info["epochs"].append(dict(epoch=epoch, order=order, steps=steps))
    info["training_seconds_including_resume_check"] = time.perf_counter() - start
    write(out / "training.json", info)
    export_and_test(trainer.model.eval(), tok, out)
    manifest = {p.name: digest(p) for p in out.iterdir() if p.is_file()}
    write(out / "hashes.json", manifest)
    print("Synthetic G2 smoke only:", out.name, full_parameters, "full params,", EPOCHS, "tiny SFT epochs")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", default="smoke")
    args = parser.parse_args()
    if not args.run.isalnum():
        parser.error("Use a new alphanumeric run ID")
    torch.manual_seed(SEED)
    torch.set_num_threads(4)
    smoke(OUTPUT / args.run)


if __name__ == "__main__":
    main()
