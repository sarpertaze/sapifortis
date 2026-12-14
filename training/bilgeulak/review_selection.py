"""Prepare blank decision forms and export explicit, hash-bound local human selections.

Rows map by one-based line to the original UTF-8 JSONL. They never contain an
automatic approval. Source evidence must be supplied by the human reviewer.
This tool validates the record and its byte identity, not the reviewer's identity.
"""
import argparse
from contextlib import contextmanager
from datetime import date
from hashlib import sha256
from itertools import zip_longest
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from dataset import normalize, read_json, required, review
from export import digest, write
from model import compact

SPLITS = {"corpus": {"train"}, "holdout": {"holdout"}, "sft": {"train", "valid", "test"}}
RIGHTS = ("training", "distribution", "commercial", "no_personal_data")


@contextmanager
def fresh(destination):
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("Choose a new output directory")
    with TemporaryDirectory(dir=destination.parent) as temporary:
        stage = Path(temporary) / "ready"
        stage.mkdir()
        yield stage
        if destination.exists():
            raise FileExistsError("Output appeared while preparing selection")
        stage.rename(destination)


def read(path):
    return read_json(path.read_text(encoding="utf8"))


def local_file(folder, name):
    if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,180}", name)
            or name.endswith(".") or name.casefold() in {"sources.json", "rows.jsonl"}):
        raise ValueError("Evidence must be a plain local filename")
    path = folder / name
    if path.is_symlink() or not path.is_file() or path.resolve().parent != folder.resolve():
        raise ValueError("Missing or unsafe evidence file")
    return path


def inputs(folder, kind):
    manifest = read(folder/"review.json")
    inventory = read(folder/"inventory.json")
    expected = inventory["holdout_sha256"] if kind == "holdout" else manifest["sha256"][kind]
    if kind == "sft":
        if expected != inventory["sha256"][kind]:
            raise ValueError("Conflicting candidate inventory")
    elif inventory["review_sha256"] != digest(folder/"review.json"):
        raise ValueError("Candidate review changed")
    if digest(folder/(kind+".jsonl")) != expected:
        raise ValueError("Candidate data changed")
    return dict(kind=kind, sha256=expected, review_sha256=digest(folder/"review.json"),
                inventory_sha256=digest(folder/"inventory.json")), manifest["sources"]


def candidate_rows(folder, kind):
    with (folder/(kind+".jsonl")).open("rb") as stream:
        for index, line in enumerate(stream, 1):
            raw = line.removesuffix(b"\n").removesuffix(b"\r")
            row = read_json(raw.decode("utf8"))
            required(row, "id", "source", "language", "family", "cluster", "text", "split")
            if row.get("reviewed") is not False or row["language"] != "en" or row["split"] not in SPLITS[kind]:
                raise ValueError(f"Expected an unreviewed English candidate on line {index}")
            yield dict(line=index, id=row["id"], source=row["source"], sha256=sha256(raw).hexdigest()), row


def template(folder, kind, decisions):
    if decisions.resolve().is_relative_to(folder.resolve()):
        raise ValueError("Use a decision directory outside the candidate set")
    binding, sources = inputs(folder, kind)
    with fresh(decisions) as stage:
        forms = {}
        with (stage/"rows.jsonl").open("xb") as output:
            for ref, row in candidate_rows(folder, kind):
                name = ref["source"]
                if name not in forms:
                    src = sources[name]
                    required(src, "source", "revision", "license", "evidence")
                    evidence = src["evidence"]
                    notice = None if evidence.startswith("https://") else digest(local_file(folder, evidence))
                    forms[name] = dict(source=src["source"], revision=src["revision"], evidence=evidence,
                        upstream_sha256=notice, license=src["license"], reviewer="", reviewed_on="",
                        rights_file="", rights_sha256="", accepted=False, **dict.fromkeys(RIGHTS, False))
                blank = dict(**ref, accepted=False, reviewer="", reviewed_on="", no_personal_data=False)
                output.write((compact(blank)+"\n").encode())
        if not forms or binding != inputs(folder, kind)[0]:
            raise ValueError("Empty or changing candidate set")
        write(stage/"sources.json", dict(binding=binding, sources=forms))
    return {"status":"pending", "kind":kind, "sources":len(forms), "accepted":0}


def approved(record, source=False):
    if record.get("accepted") is not True:
        raise ValueError("Missing explicit source or row acceptance")
    flags = RIGHTS if source else ("no_personal_data",)
    if any(record.get(k) is not True for k in flags):
        raise ValueError("Missing rights or personal-data clearance")
    required(record, "reviewer", "reviewed_on")
    if normalize(record["reviewer"]) in {"unknown", "pending", "none", "n/a", "null"}:
        raise ValueError("No reviewer")
    try:
        stamp = date.fromisoformat(record["reviewed_on"])
    except ValueError:
        raise ValueError("Review date must be YYYY-MM-DD") from None
    if stamp.isoformat() != record["reviewed_on"] or stamp > date.today():
        raise ValueError("Invalid review date")


def source_record(folder, decisions, stage, original, form, number):
    approved(form, True)
    required(form, "license", "rights_file", "rights_sha256")
    for key in ("source", "revision", "evidence"):
        if form[key] != original[key]:
            raise ValueError("Changed source identity")
    declared = original["license"]
    if declared.endswith(", jurisdiction review pending"):
        declared = declared.removesuffix(", jurisdiction review pending")
    if declared != "pending" and declared != form["license"]:
        raise ValueError("Cannot replace a declared upstream license")
    rights = local_file(decisions, form["rights_file"])
    if not 0 < rights.stat().st_size <= 16 * 1024 * 1024:
        raise ValueError("Missing or oversized rights documentation")
    evidence = rights.read_bytes()
    if not evidence.strip() or sha256(evidence).hexdigest() != form["rights_sha256"].lower():
        raise ValueError("Invalid rights evidence digest")
    name = f"rights-{number}.bin"
    (stage / name).write_bytes(evidence)
    record = {**original, **{k:form[k] for k in (*RIGHTS, "reviewer", "reviewed_on", "license")},
              "human_reviewed":True, "upstream_license":original["license"],
              "evidence":name, "rights_sha256":sha256(evidence).hexdigest(), "upstream_evidence":original["evidence"]}
    if not original["evidence"].startswith("https://"):
        notice = local_file(folder, original["evidence"]).read_bytes()
        if not notice.strip() or sha256(notice).hexdigest() != form["upstream_sha256"]:
            raise ValueError("Changed upstream notice")
        record["upstream_evidence"] = f"source-{number}.txt"
        record["upstream_sha256"] = form["upstream_sha256"]
        (stage/record["upstream_evidence"]).write_bytes(notice)
    original_notice = original.get("original_notice")
    if original_notice and not original_notice.startswith("https://"):
        data = local_file(folder, original_notice).read_bytes()
        if not data.strip():
            raise ValueError("Empty original notice")
        record["original_notice"] = f"original-{number}.txt"
        record["original_notice_sha256"] = sha256(data).hexdigest()
        (stage/record["original_notice"]).write_bytes(data)
    return record


def decisions_in(path):
    with path.open(encoding="utf8") as stream:
        for line in stream:
            yield read_json(line)


def export(folder, kind, decisions, destination):
    if any(destination.resolve().is_relative_to(root.resolve()) for root in (folder, decisions)):
        raise ValueError("Use an independent destination")
    binding, sources = inputs(folder, kind)
    def approvals():
        return {name:digest(decisions/name) for name in ("sources.json","rows.jsonl")}
    hashes = approvals()
    forms = read(decisions/"sources.json")
    if forms.get("binding") != binding:
        raise ValueError("Decisions are for a different candidate set")
    counts, used, ids, texts, groups = {}, {}, set(), set(), {}
    with fresh(destination) as stage:
        path = stage / (kind+".jsonl")
        with path.open("xb") as output, (stage/"accepted.jsonl").open("xb") as audit:
            for candidate, form in zip_longest(candidate_rows(folder,kind), decisions_in(decisions/"rows.jsonl")):
                if candidate is None or form is None:
                    raise ValueError("Decision coverage mismatch")
                ref, row = candidate
                if any(form.get(k) != v for k,v in ref.items()):
                    raise ValueError("Row binding changed")
                if form.get("accepted") is False:
                    continue
                approved(form)
                if kind == "sft":
                    required(row, "task")
                source, split = ref["source"], row["split"]
                if source not in used:
                    used[source] = source_record(folder, decisions, stage, sources[source],
                                                  forms["sources"][source], len(used)+1)
                key = normalize(row["id"])
                text = sha256(normalize(row["text"]).encode()).digest()
                if key in ids or text in texts:
                    raise ValueError("Duplicate accepted candidate")
                ids.add(key)
                texts.add(text)
                for field in ("family", "cluster"):
                    if groups.setdefault((field, normalize(row[field])), split) != split:
                        raise ValueError("Split leakage")
                row["reviewed"] = True
                row["human_reviewed"] = True
                encoded = compact(row)+"\n"
                if len(encoded) > 65536:
                    raise ValueError("Chunk oversized documents before review")
                output.write(encoded.encode())
                audit.write((compact({**ref, "selected_sha256":sha256(encoded.encode()).hexdigest(),
                                      "reviewer":form["reviewer"], "reviewed_on":form["reviewed_on"],
                                      "accepted":True, "no_personal_data":True})+"\n").encode())
                counts[split] = counts.get(split,0) + 1
        if set(counts) != SPLITS[kind]:
            raise ValueError("No accepted rows or incomplete split coverage")
        if kind == "sft":
            result = subprocess.run(["node", str(Path(__file__).with_name("check-targets.mjs")), str(path)],
                                    timeout=300, capture_output=True)
            if result.returncode:
                raise ValueError("Browser rejected a selected SFT target")
        if binding != inputs(folder,kind)[0] or hashes != approvals():
            raise ValueError("Input changed during export")
        manifest = dict(sources=used, sha256={kind:digest(path)}, selection=dict(candidate=binding,
                        decisions=hashes, accepted_sha256=digest(stage/"accepted.jsonl"), counts=counts))
        write(stage/"review.json", manifest)
        review(stage/"review.json")
    return {"kind":kind, "counts":counts, "sha256":manifest["sha256"][kind]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["template", "export"])
    parser.add_argument("--kind", choices=SPLITS.keys(), required=True)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--decisions", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if (args.operation == "export") != bool(args.output):
        parser.error("Supply --output only for export")
    try:
        result = (template(args.input, args.kind, args.decisions) if not args.output
                  else export(args.input, args.kind, args.decisions, args.output))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.TimeoutExpired) as error:
        # Keep candidate row contents, reviewer identifiers and local paths out of CLI diagnostics.
        if type(error) is ValueError and re.fullmatch(r"[A-Za-z0-9 .'-]{1,120}", str(error)):
            parser.error(str(error))
        parser.error("Cannot verify selection. Check file format, local evidence and destination.")
    print(compact(result))
