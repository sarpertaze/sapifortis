"""Reproducible pretraining-only review of the exact local December English snapshot.
Preserve the source candidates and held-out articles. This produces a screening report,
not a human review, a license for model outputs or authorization to distribute weights.
"""
from pathlib import Path
from collections import Counter
import re
import json
from hashlib import sha256
import unicodedata

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / ".cache/bilgeulak-data"
SRC = BASE / "english-v1"
DEST = BASE / "local-dec12"
PIN = "47b43f693a531a19f7afa61a76cc794cbb32b044361541e4d9fd272b4f91fbb0"
NOTICES = {
    "dotnet/docs": "d0477250be0d9a8d342c414d5e3be0a9092e2d465710a4157756507d29e52ce4",
    "mdn/content": "97dee4f0f64c80b40e6dde3d6aee23ca75a631de312f5ae8bd91dfd94d8c5f18",
    "python": "995420cdfc1883b10e4aa3fc2fba301dffdc75dc5acd2bd1c4edb51c6d9c420a",
    "sapifortis": "269e682644338d9489643dd5a0cc2cf3121145a73f4806cf694a9a67faaced9e",
}
WIKI = 'encyclopedia'
PRIVATE = re.compile(r"@|https?://|www\.|[<>|\\\x00-\x09\x0b-\x1f]|\d{5}|(?:\d[ .()/-]*){7,}|"
                     r"\b(?:contacts?|addresses?|e-?mail|telephone|mobile number|password|api key|secret|"
                     r"residen(?:ts?|ce)|passport|patient|diagnos\w+|birth\w*|born|died|divorc\w+|"
                     r"marri\w+|spouse|wife|husband|siblings?|sons?|daughters?|parents?|widow|"
                     r"mother|father|family|children|obituary|injur\w+|victims?|murder\w*|"
                     r"arrest\w*|convict\w*|sexual\w*|religion|ethnic\w*|suicide|medical|"
                     r"he|his|she|her|hers|him|himself|herself|Mr|Mrs|Dr|Ms|professor)\b",re.I)
NAME = re.compile(r"\b[A-Z][a-z]{1,}(?:\s+[A-Z]\.)?\s+[A-Z][a-z]{1,}\b")
EXCLUDE = re.compile(r"\b(?:fair use|all rights reserved|copyright|reprinted|quoted|noncommercial|"
                     r"permission of|personal communication|subject to license|confidential|"
                     r"weapon\w*|ammunition|attack\w*|bomb\w*|gun|rifle|missiles?|battle\w*|"
                     r"military|firearm\w*|explosive\w*|terror\w*)\b",re.I)


def digest(path):
    with path.open("rb") as f:
        return __import__("hashlib").file_digest(f,"sha256").hexdigest()


def rule(p, wiki):
    if not p.strip() or PRIVATE.search(p):
        return "privacy"
    if EXCLUDE.search(p):
        return "excluded_topic"
    if wiki:
        if '"' in p or '“' in p or '”' in p:
            return "quotation"
        if NAME.search(p):
            return "possible_name"
    return None


def screen():
    manifest = SRC/"review.json"
    if digest(manifest)!=PIN:
        raise ValueError("Unreviewed input revision")
    data = json.loads(manifest.read_text("utf8"))
    if set(data["sources"]) != {*NOTICES,WIKI}:
        raise ValueError("Source set changed")
    for key,source in data["sources"].items():
        if key!=WIKI and digest(SRC/source["evidence"])!=NOTICES[key]:
            raise ValueError("Source notice changed")
        if key=="sapifortis":
            if digest(ROOT/source["source"])!=source["revision"]:
                raise ValueError("Help changed")
        else:
            archive = {WIKI:"en00.parquet","python":"source.zip"}.get(key,"source.tar.gz")
            if digest(BASE/"upstream"/key/archive)!=source["archive_sha256"]:
                raise ValueError("Source snapshot changed")
    file = SRC/"corpus.jsonl"
    if digest(file)!=data["sha256"]["corpus"]:
        raise ValueError("Unverified candidate rows")
    DEST.mkdir(exist_ok=False)
    stats = {k:Counter() for k in data["sources"]}
    seen = set()
    with file.open(encoding="utf8") as lines, (DEST/"screened.jsonl").open("xb") as out:
        for line in lines:
            row = json.loads(line)
            k = row["source"]
            s = stats[k]
            if row["split"]!="train" or row["language"]!="en" or row["reviewed"] is not False:
                raise ValueError("Unexpected source or split")
            if k==WIKI and not re.fullmatch(r"https://en\.wikipedia\.org/\?curid=\d+",row["path"]):
                raise ValueError("Missing article attribution")
            parts = []
            for part in row["text"].split("\n\n"):
                reason = rule(part,k==WIKI)
                if reason:
                    s[reason]+=1
                else:
                    parts.append(part)
            text = "\n\n".join(parts)
            if len(text)<90:
                s["dropped"]+=1
                continue
            normalized = " ".join(unicodedata.normalize("NFKC",text).casefold().split())
            h = sha256(normalized.encode()).hexdigest()
            if h in seen:
                s["duplicates"]+=1
                continue
            seen.add(h)
            s["retained"]+=1
            s["bytes"]+=len(text.encode())
            row.update(parent_id=row["id"],id="local-"+h[:32],text=text,screen="dec12-v1")
            out.write((json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode())
    report = dict(input_manifest=PIN,input_corpus=digest(file),screen=digest(Path(__file__)),
                  selection=digest(DEST/"screened.jsonl"),counts=stats,human_reviewed=False,
                  release_approved=False)
    (DEST/"screening.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    print(json.dumps(report))


if __name__=="__main__":
    screen()
