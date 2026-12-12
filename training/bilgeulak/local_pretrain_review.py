"""Materialize unapproved candidates for independent review. Never grants human review."""
import json
from pathlib import Path
from shutil import copyfile
from screen_local import ROOT, SRC, DEST, BASE, NOTICES, PIN, WIKI, digest, rule

SELECTION = "2b0abd7ffed132e91274c8e5f5d55744a21eb6ff9928ee7caf4c56745367f745"
ASSESSMENT = "366599071c04699fcd4737fdc3cbd816f1eb1ee444256a4b7020283492f94f98"
SCREEN = "6ead40d5b555018d95ab4af8b3ed785be9f85c18e9a8b289c94a935c7e8f683f"
REVIEWER = "Codex, source assessment and automated screening only, 2026-12-12"
# Conditional source-text rights from the attached license analysis, not a grant for model release.
TEXT_TERMS = {
    "sapifortis": "MIT",
    "python": "PSF-2.0 and included notices",
    "mdn/content": "CC-BY-SA-2.5 prose",
    "dotnet/docs": "CC-BY-4.0 prose",
    WIKI: "CC-BY-SA-3.0 as labeled by the dataset card",
}


def check(path, expected):
    if digest(path) != expected:
        raise ValueError("Review does not apply to changed file " + path.name)


def main():
    evidence = ROOT / "docs/BILGEULAK-LOCAL-SOURCES.md"
    src = SRC / "review.json"
    selected = DEST / "screened.jsonl"
    check(src, PIN)
    check(evidence, ASSESSMENT)
    check(selected, SELECTION)
    check(Path(__file__).with_name("screen_local.py"), SCREEN)
    sources = json.loads(src.read_text("utf8"))["sources"]
    if {k: v["license"] for k,v in sources.items()} != TEXT_TERMS:
        raise ValueError("Source terms changed")
    out = BASE / "dec12-screening-candidates"
    out.mkdir(exist_ok=False)
    copyfile(evidence,out/evidence.name)
    for k,h in NOTICES.items():
        name = sources[k]["evidence"]
        check(SRC/name,h)
        copyfile(SRC/name,out/name)
    counts = {k:0 for k in sources}
    privacy = {k:{"examined":0, "hits":0} for k in sources}
    target = out/"corpus.jsonl"
    with selected.open(encoding="utf8") as f, target.open("xb") as w:
        for line in f:
            row = json.loads(line)
            key = row["source"]
            if row["reviewed"] is not False or row["split"]!="train" or row["language"]!="en":
                raise ValueError("Unexpected review state")
            for part in row["text"].split("\n\n"):
                privacy[key]["examined"] += 1
                if rule(part,key==WIKI):
                    privacy[key]["hits"] += 1
                    raise ValueError("Excluded paragraph remained")
            if not row["parent_id"] or not row["path"]:
                raise ValueError("Missing provenance")
            counts[key] += 1
            row.update(reviewed=False, screening_method="automated_dec12_screen")
            w.write((json.dumps(row,ensure_ascii=False,separators=(",",":"))+"\n").encode())
    check(selected,SELECTION)
    if sum(counts.values())!=71715 or not all(counts.values()):
        raise ValueError("Selection changed")
    for key,source in sources.items():
        terms_verified = source["license"] == TEXT_TERMS[key] and digest(out/evidence.name) == ASSESSMENT
        screened = privacy[key]["examined"] >= counts[key] and privacy[key]["hits"] == 0
        source.update(screened_by=REVIEWER, reviewer="", original_notice=source["evidence"],
                      evidence=evidence.name, commercial=False, distribution=False,
                      training=False, no_personal_data=False, privacy_report=privacy[key],
                      terms_match=terms_verified, automatic_scan_passed=screened)
    report = dict(scope="review_candidates",human_reviewed=False,release_approved=False,
                  sources=sources, assessment_sha256=ASSESSMENT,screen_sha256=SCREEN,
                  selected_sha256=SELECTION,counts=counts,sha256=dict(corpus=digest(target)))
    (out/"review.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    (out/"inventory.json").write_text(json.dumps(dict(counts=counts,review_sha256=digest(out/"review.json"),
        candidate_sha256=digest(target),accepted=0),indent=2),encoding="utf8")
    print(counts)


if __name__=="__main__":
    main()
