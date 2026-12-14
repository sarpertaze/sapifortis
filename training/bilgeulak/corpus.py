"""Build unreviewed, local English prose candidates and a disjoint evaluation sample.
No model updates, profile access, code execution from archives or network operations.
"""
from collections import Counter
import argparse
from hashlib import sha256
import json
from pathlib import Path
import random
import re
import tarfile
import sys
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".cache/bilgeulak-data"
ENC = "encyclopedia"
WIKI_REV = "b04c8d1ceb2f5cd4588862100d08de323dccfbaa"
WIKI_SHA = "382e7f6f09e488b24793a7f7cfc659879d5a22da2cf2efec6491665f0c019677"
WIKI_FILE = "20231101.en/train-00000-of-00041.parquet"
WIKI_URL = f"https://huggingface.co/datasets/wikimedia/wikipedia/resolve/{WIKI_REV}/{WIKI_FILE}"
SOURCES = {"python": ("PSF-2.0 and included notices", "license.txt"),
           "mdn/content": ("CC-BY-SA-2.5 prose", "LICENSE.md"),
           "dotnet/docs": ("CC-BY-4.0 prose", "LICENSE")}


def digest(path):
    h = sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(2**20), b""):
            h.update(chunk)
    return h.hexdigest()


def encoded(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


def key(text):
    return sha256(" ".join(unicodedata.normalize("NFKC",text).casefold().split()).encode()).hexdigest()


def members(repo, folder, origin):
    """Read only bounded text entries. Archive paths never become output paths."""
    if repo == "python":
        archive = folder / "source.zip"
        if digest(archive) != origin["sha256"]:
            raise ValueError("Python archive changed")
        with zipfile.ZipFile(archive) as z:
            for entry in z.infolist():
                name = entry.filename.partition("/")[2]
                if name.endswith(".txt") and entry.file_size <= 2**20:
                    yield name, z.read(entry).decode("utf8")
        return
    archive = folder / "source.tar.gz"
    if digest(archive) != origin["sha256"]:
        raise ValueError("Unverified archive")
    with tarfile.open(archive, "r|gz") as tf:
        if origin["revision"] != tf.pax_headers.get("comment"):
            raise ValueError("Source revision mismatch")
        for entry in tf:
            if not entry.isfile() or entry.size > 2**20:
                continue
            name = entry.name.partition("/")[2]
            if (name == SOURCES[repo][1] or
                (name.startswith("files/en-us/") and name.endswith("/index.md")) or
                (name.startswith("docs/") and name.endswith(".md"))):
                yield name, tf.extractfile(entry).read().decode("utf-8-sig")


def paragraphs(doc):
    doc = re.sub(r"\A---\s*\n.*?\n---[ \t]*\n", "", doc.replace("\r\n", "\n"), flags=re.S)
    doc = re.sub(r"<!--.*?-->", "", doc, flags=re.S)
    doc = re.sub(r"(?ms)^[ \t]*(\x60{3,}|~{3,})[^\n]*\n.*?^[ \t]*\1\s*$", "", doc)
    for p in re.split(r"\n\s*\n", doc):
        if re.search(r"(?m)^(?: {3,}|\t|[#|>]|[-*] |[0-9]+[.)] )",p):
            continue
        p = re.sub(r"\[([^\[\]\n]+)\]\([^)]+\)",r"\1",p)
        p = re.sub(r"\*\*([^*\n]+)\*\*",r"\1",p)
        p = " ".join(p.split())
        if not 70 <= len(p) <= 1400 or not p.endswith((".", "!", "?", '."', ".”")):
            continue
        if re.search(r"[@{}<>|\\\x60]|://|www\.|\b(?:\d{1,3}\.){3}\d|\d{6}|[A-Za-z0-9_-]{36,}|\[\!|!\[|[^\x20-\x7e\u2010-\u2026]",p):
            continue
        if len(re.findall(r"\b[a-zA-Z]{2,}\b",p)) < 10 or not re.search(
                r"\b(?:an?|the|you|is|are|that|can|will|this|it|be|have|to|of|in)\b",p,re.I):
            continue
        yield p


def documents(repo, folder, origin, out):
    found = False
    for name, doc in members(repo,folder,origin):
        if name == SOURCES[repo][1]:
            (out / (repo.replace("/","-") + "-notice.txt")).write_text(doc,encoding="utf8")
            found = True
        elif not re.search(r"(^|/)(?:whatsnew|copyright|about|bugs|changelog|contributors|license|authors|security|includes|snippets)([./]|$)",name,re.I):
            yield name, paragraphs(doc)
    if not found:
        raise ValueError(f"Missing license evidence for {repo}")


def encyclopedia():
    """Select general prose only. Automated exclusions do not constitute a privacy review."""
    archive = BASE / "upstream/encyclopedia/en00.parquet"
    if digest(archive) != WIKI_SHA:
        raise ValueError("Unverified English Wikipedia snapshot")
    sys.path.append(str(BASE/"reader"))
    import pyarrow.parquet as pq
    avoid = re.compile(r"\b(born|died|births|deaths|biography|obituary|married|divorced|living people|"
                       r"sexual|victim|murder|suicide|criminal|convicted|weapons?|bomb|rifle|firearm|"
                       r"assault|genocide|missiles?|military|terrorism|pornograph\w*|abuse)\b", re.I)
    unsafe = re.compile(r"[@<>|\\{}\x00-\x09\x0b-\x1f]|://|www\.|\b(?:\d{1,3}\.){3}\d|\d{6}|"
                        r"\b(?:\+?\d[\s.()-]*){8,}\b|[A-Za-z0-9_-]{36,}")
    footer = re.compile(r"\n(?:References|Notes|External links|See also|Further reading|Bibliography)\s*\n",re.I)
    english = re.compile(r"\b(?:an?|the|is|are|that|can|will|this|it|be|have|to|of|in)\b",re.I)
    def prose(text):
        for part in text.splitlines():
            if not 95 <= len(part) <= 1800 or not part.endswith((".", "!", "?", '."', ".”")):
                continue
            if unsafe.search(part) or avoid.search(part) or not english.search(part):
                continue
            if not part.isascii() and sum(c.isascii() for c in part)<0.9*len(part):
                continue
            yield " ".join(part.split())
    for batch in pq.ParquetFile(archive).iter_batches(batch_size=128,columns=["id","title","text"]):
        for row in batch.to_pylist():
            if not str(row["id"]).isdigit() or not row["title"] or re.match(
                r"(?:List of |Timeline of |[0-9]{3,4} in )",row["title"],re.I):
                continue
            text = footer.split(row["text"][:16000],1)[0]
            if len(text)<260 or avoid.search(text[:700]) or "may refer to:" in text[:180]:
                continue
            yield "https://en.wikipedia.org/?curid="+str(row["id"]),prose(text)


def build(sources, run):
    if not re.fullmatch("[a-zA-Z0-9_-]+",run) or run in ("upstream","sft","sft-v1","reader"):
        raise ValueError("Choose a fresh data folder")
    out = BASE / run
    out.mkdir(parents=True,exist_ok=False)
    stats, manifests, seen, candidates = {}, {}, set(), []
    def add(source, path, parts):
        group = key(source + "/" + path)[:24]
        split = "holdout" if int(group[:8],16) % 50 == 0 and source != "sapifortis" else "train"
        count = stats.setdefault(source, Counter())
        collected = []
        for part in parts:
            if not part:
                continue
            h = bytes.fromhex(key(part))
            if h in seen:
                count["duplicates"] += 1
                continue
            seen.add(h)
            collected.append(part)
        block = ""
        for part in [*collected, None]:
            if block and (part is None or len(block)+len(part)>3500):
                h = key(block)
                candidates.append(dict(id="doc-"+h[:32], source=source, language="en",
                    family="doc-"+group, cluster="doc-"+group, split=split, reviewed=False,
                    path=path, text=block))
                count[split] += 1
                count[split+"_bytes"] += len(block.encode())
                block = ""
            if part:
                block = (block+"\n\n"+part).strip()

    def pending(source, revision, license, evidence):
        return dict(source=source,revision=revision,license=license,evidence=evidence,
                    reviewer="",training=False,commercial=False,distribution=False,no_personal_data=False)

    src = ROOT / "assets/languages/core/en-US.json"
    help_data = json.loads(src.read_text(encoding="utf8"))["help"]
    manifests["sapifortis"] = pending("assets/languages/core/en-US.json",digest(src),"MIT","sapifortis-notice.txt")
    (out/"sapifortis-notice.txt").write_bytes((ROOT/"LICENSE").read_bytes())
    for article in json.loads((ROOT/"src/main/bilgeulak/reviews.json").read_text(encoding="utf8")):
        k = article["id"]
        title, summary, _, steps, note = help_data[k]
        add("sapifortis", k, [title,summary,*steps,note])
    for repo in sources:
        if repo == ENC:
            manifests[repo] = pending(WIKI_URL,WIKI_REV,"CC-BY-SA-3.0 as labeled by the dataset card",
                                      "https://huggingface.co/datasets/wikimedia/wikipedia")
            manifests[repo].update(archive_sha256=WIKI_SHA, attribution="Wikipedia contributors by page ID",
                                   edits="English prose selection, filtering, whitespace normalization and chunking")
            for path, parts in encyclopedia():
                add(repo,path,parts)
            continue
        directory = BASE/"upstream"/repo
        origin = json.loads((directory/"origin.json").read_text(encoding="utf8"))
        if origin["repo"] != repo:
            raise ValueError("Source mismatch")
        manifests[repo] = pending(origin["url"],origin["revision"],SOURCES[repo][0],
                                  repo.replace("/","-")+"-notice.txt")
        manifests[repo]["archive_sha256"] = origin["sha256"]
        for path, parts in documents(repo,directory,origin,out):
            add(repo,path,parts)
        if not stats[repo]["train"]:
            raise ValueError("Empty source "+repo)
    random.Random(621).shuffle(candidates)
    for split, name in (("train","corpus"),("holdout","holdout")):
        with (out/(name+".jsonl")).open("xb") as f:
            for row in candidates:
                if row["split"] == split:
                    f.write((encoded(row)+"\n").encode())
    write(out/"review.json",dict(sources=manifests,sha256=dict(corpus=digest(out/"corpus.jsonl"))))
    report = dict(status="candidates_only",counts=stats,holdout_sha256=digest(out/"holdout.jsonl"),
                  generator=digest(Path(__file__)),review_sha256=digest(out/"review.json"))
    write(out/"inventory.json",report)
    print(encoded(report))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run",required=True)
    parser.add_argument("--sources",nargs="*",choices=[*SOURCES,ENC],default=[])
    opts = parser.parse_args()
    build(opts.sources,opts.run)
