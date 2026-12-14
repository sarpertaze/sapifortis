"""Recover additional English documentation prose for review, entirely offline."""
from collections import Counter
import json
from pathlib import Path
import random
import re

from corpus import BASE, SOURCES, digest, encoded, key, members, paragraphs, write
from screen_local import NAME, NOTICES, PIN, SRC, rule


DEST = BASE / "tech-prose"
HOLDOUT = "327459724f31c4386b1187857d568748d6dd12582a971e5895bd874eb4cf1a91"
SKIP = re.compile(r"(^|/)(?:whatsnew|copyright|about|bugs|changelog|contributors|license|authors|"
                  r"security|includes|snippets|samples|acknowledgments|credits)([./]|$)", re.I)
LIST = re.compile(r"(?m)^[ \t]*(?:[-*+]|\d+[.)])[ \t]+")
BAD = re.compile(r"[\[\]{}<>|\\\x60@=]|://|www\.|(?:\*{2}|::|;;)|"
                 r"\b(?:credentials?|token\s+values?|username|author|contributed|thanks to|"
                 r"exploit|malware|phishing|injection|vulnerabilit\w*)\b", re.I)


def recover(doc):
    doc = re.sub(r"\A---[ \t]*\n.*?\n---[ \t]*\n", "", doc.replace("\r\n", "\n"), flags=re.S)
    doc = re.sub(r"<!--.*?(?:-->|\Z)", "\n\n", doc, flags=re.S)
    doc = re.sub(r"(?ms)^[ \t>]*(\x60{3,}|~{3,})[^\n]*\n.*?(?:^[ \t>]*\1[ \t]*$|\Z)", "\n\n", doc)
    doc = LIST.sub("\n\n", doc)
    for section in re.split(r"\n\s*\n", doc):
        if not 70 <= len(section) <= 4096 or section.lstrip().startswith(("#", ">", "!", "|", ":")):
            continue
        p = " ".join(section.split())
        if not p.endswith((".", "!", "?", '."', ".”")):
            continue
        # Keep visible identifiers, never evaluate templates, code or URLs.
        p = re.sub(r"(?<!!)\[([^\[\]]+)\]\((?:[^()]|\([^()]*\))+\)", r"\1", p)
        p = re.sub(r"\{\{(?:domxref|jsxref|cssxref|htmlattrxref|glossary)\(\"([\w. -]+)\"\)\}\}", r"\1", p, flags=re.I)
        p = re.sub(r"\x60([\w.$#-]+(?:\(\))?)\x60", r"\1", p)
        p = re.sub(r"(?<!\w)(\*{1,2}|_)([^*_]+)\1(?!\w)", r"\2", p)
        if BAD.search(p) or NAME.search(p) or rule(p, False):
            continue
        yield from paragraphs(p)


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def check(path, expected):
    if digest(path) != expected:
        raise ValueError(f"Unexpected source bytes: {path.name}")


def build():
    if DEST.exists() or DEST.is_symlink():
        raise FileExistsError(DEST)
    check(SRC / "review.json", PIN)
    original = read(SRC / "review.json")
    seen, groups, rows, counts, sources, notices = set(), {}, [], {}, {}, {}
    prior = {"corpus": original["sha256"]["corpus"], "holdout": HOLDOUT}
    for kind, sha in prior.items():
        path = SRC / (kind + ".jsonl")
        check(path, sha)
        with path.open(encoding="utf8") as stream:
            for line in stream:
                row = json.loads(line)
                if row["source"] in SOURCES:
                    groups[row["family"]] = row["split"]
                seen.add(key(row["text"]))
                seen.update(key(p) for p in row["text"].split("\n\n"))
    for repo, (license_name, notice) in SOURCES.items():
        folder = BASE / "upstream" / repo
        origin = read(folder / "origin.json")
        src = original["sources"][repo]
        if (origin["repo"], origin["url"], origin["revision"], origin["sha256"], license_name) != (
                repo, src["source"], src["revision"], src["archive_sha256"], src["license"]):
            raise ValueError("Changed archive metadata")
        check(SRC / src["evidence"], NOTICES[repo])
        sources[repo] = dict(src, human_reviewed=False, model_distribution_authorized=False,
                             attribution=f"{repo} contributors, source paths in each row",
                             edits="Select prose, remove markup, retain simple inline identifiers, normalize spacing, filter and group")
        stats = counts[repo] = Counter()
        for path, doc in members(repo, folder, origin):
            if path == notice:
                if doc != (SRC / src["evidence"]).read_text(encoding="utf8").replace("\r\n", "\n") and (
                        doc.replace("\r\n", "\n") != (SRC / src["evidence"]).read_text(encoding="utf8")):
                    raise ValueError("Unexpected notice")
                notices[src["evidence"]] = (SRC / src["evidence"]).read_bytes()
                continue
            if SKIP.search(path):
                continue
            group = key(repo + "/" + path)[:24]
            family = "doc-" + group
            split = "holdout" if int(group[:8], 16) % 50 == 0 else "train"
            if groups.setdefault(family, split) != split:
                raise ValueError("Document split mismatch")
            block = ""
            for p in [*recover(doc), None]:
                if p is not None:
                    fingerprint = key(p)
                    if fingerprint in seen:
                        stats["duplicates"] += 1
                        continue
                    seen.add(fingerprint)
                if block and (p is None or len(block) + len(p) + 2 > 3500):
                    h = key(block)
                    if "\n" not in block or h not in seen:
                        seen.add(h)
                        rows.append(dict(id="doc-" + h[:32], source=repo, language="en", family=family,
                                         cluster=family, split=split, reviewed=False, path=path, text=block))
                        stats[split] += 1
                        stats[split + "_bytes"] += len(block.encode())
                    block = ""
                if p:
                    block = (block + "\n\n" + p).strip()
        if not stats["train"] or src["evidence"] not in notices:
            raise ValueError("Missing source or license")
        print(repo, stats, flush=True)
    random.Random(621).shuffle(rows)
    DEST.mkdir(exist_ok=False)
    for name, data in notices.items():
        (DEST / name).write_bytes(data)
    for split, kind in (("train", "corpus"), ("holdout", "holdout")):
        with (DEST / (kind + ".jsonl")).open("xb") as stream:
            for row in rows:
                if row["split"] == split:
                    stream.write((encoded(row) + "\n").encode())
    hashes = {k: digest(DEST / (k + ".jsonl")) for k in prior}
    write(DEST / "review.json", dict(sources=sources, sha256=hashes, human_reviewed=False, release_approved=False))
    report = dict(status="candidates_only", counts=counts, human_reviewed=False, excluded_inputs=prior,
                  generator=digest(Path(__file__)), holdout_sha256=hashes["holdout"], sha256=hashes,
                  review_sha256=digest(DEST / "review.json"))
    write(DEST / "inventory.json", report)
    print(encoded(report))


if __name__ == "__main__":
    build()
