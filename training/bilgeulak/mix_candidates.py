"""Build a deterministic, shuffled English review pool. No approval is inferred."""
from collections import Counter, defaultdict
from contextlib import ExitStack
import json
from pathlib import Path
import sys

from check_prose import BASE, fingerprint, pending, require, rows
from export import digest, write
from review_selection import fresh, inputs, local_file, read

SETS = ("dec12-screening-candidates", "tech-prose", "browser-prose", "books-v1")


def build(destination):
    sources, pins = {}, {}
    held = {k: set() for k in ("family", "cluster")}
    ids, texts = set(), set()
    counts = defaultdict(Counter)
    dropped = Counter()
    with fresh(destination) as out, ExitStack() as stack:
        for kind, split in (("holdout", "holdout"), ("corpus", "train")):
            offsets = []
            files = []
            for name in (("english-v1",) if kind == "holdout" else ()) + SETS:
                folder = BASE/name
                path = folder/(kind+".jsonl")
                if name == SETS[0] and kind == "holdout":
                    continue
                if name == "english-v1":
                    pin = digest(path)
                else:
                    binding, records = inputs(folder, kind)
                    pin = binding["sha256"]
                    pending(read(folder/"review.json"))
                    for key, src in records.items():
                        pending(src)
                        notice = local_file(folder, src["evidence"])
                        target = out/(name+"-"+notice.name)
                        if not target.exists():
                            target.write_bytes(notice.read_bytes())
                        original = src.get("original_notice")
                        if original and not original.startswith("https://"):
                            raw = local_file(folder, original).read_bytes()
                            with (out/original).open("xb") as copy:
                                copy.write(raw)
                        sources[name+"/"+key] = dict(src, evidence=target.name)
                pins[name+"/"+kind] = pin
                files.append(stack.enter_context(path.open("rb")))
                offset = 0
                with path.open("rb") as stream:
                    for row in rows(path, pin):
                        pending(row)
                        require(row["split"] == split and row["reviewed"] is False and
                                row["language"] == "en", "Unexpected row")
                        key, text = fingerprint(row["id"]), fingerprint(row["text"])
                        groups = {k: fingerprint(row[k]) for k in held}
                        if key in ids or text in texts:
                            dropped["duplicate"] += 1
                        elif split == "train" and any(v in held[k] for k,v in groups.items()):
                            dropped["held_group"] += 1
                        else:
                            ids.add(key)
                            texts.add(text)
                            if split == "holdout":
                                for k,v in groups.items():
                                    held[k].add(v)
                            if name != "english-v1":
                                offsets.append((key, len(files)-1, offset, name))
                        offset += len(stream.readline())
                print(name, split, len(offsets), flush=True)
            with (out/(kind+".jsonl")).open("xb") as output:
                for key, i, offset, name in sorted(offsets):
                    files[i].seek(offset)
                    row = json.loads(files[i].readline())
                    require(fingerprint(row["id"]) == key, "Offset changed")
                    row["source"] = name+"/"+row["source"]
                    counter = counts[row["source"]]
                    counter[split] += 1
                    counter[split+"_bytes"] += len(row["text"].encode())
                    output.write((json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode())
        for ref, pin in pins.items():
            require(digest(BASE/(ref+".jsonl")) == pin, "Source changed")
        write(out/"review.json",dict(sources=sources,human_reviewed=False,
                                    sha256=dict(corpus=digest(out/"corpus.jsonl"))))
        write(out/"inventory.json",dict(counts=counts,inputs=pins,excluded=dropped,accepted=0,
              status="unreviewed_candidates",review_sha256=digest(out/"review.json"),
              holdout_sha256=digest(out/"holdout.jsonl"),generator=digest(Path(__file__))))
        print(dict(dropped))


if __name__ == "__main__":
    name = sys.argv[1]
    require(name.isascii() and name.replace("-","").isalnum(), "Invalid pool name")
    build(BASE/name)
