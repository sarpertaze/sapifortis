"""Local selection boundary tests. Only ephemeral synthetic decision records are used."""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
import unittest
import plan_200m

from dataset import review, rows, verify
from export import digest, write
from model import compact
from review_selection import RIGHTS, export, read, template


class SelectionTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def fixture(self, kind):
        src, forms, out = (self.root / (kind + suffix) for suffix in ("_src","_forms","_out"))
        src.mkdir()
        (src/"notice.txt").write_text("Synthetic notice for testing only", encoding="utf8")
        spec = dict(source="synthetic unit test", license="pending", revision="fixture", evidence="notice.txt",
                    reviewer="", **dict.fromkeys(RIGHTS, False))
        candidate = src / (kind+".jsonl")
        entries = []
        splits = ["train","valid","test"] if kind == "sft" else ["holdout" if kind=="holdout" else "train"]*2
        for i, split in enumerate(splits):
            key = f"{kind}-{i}"
            row = dict(id=key, language="en", text="Fixture "+key, source="sample", split=split,
                       family=key, cluster=key, reviewed=False)
            if kind == "sft":
                row.update(task="clarify", target=dict(schema_version=1,kind="clarify"))
            entries.append(row)
        candidate.write_bytes(b"".join((compact(r)+"\n").encode() for r in entries))
        hashes = {kind:digest(candidate)}
        write(src/"review.json",dict(sources={"sample":spec},sha256=hashes))
        write(src/"inventory.json",dict(review_sha256=digest(src/"review.json"),
              sha256=hashes,holdout_sha256=hashes[kind]))
        template(src,kind,forms)
        return src,forms,out

    def simulate(self, forms, all_rows=False):
        right = forms/"simulated.txt"
        right.write_text("Synthetic test only. No rights conferred.",encoding="utf8")
        sheet = read(forms/"sources.json")
        decision = dict(accepted=True,no_personal_data=True,reviewer="unit-test-only",reviewed_on="2026-01-01")
        src = sheet["sources"]["sample"]
        src.update(**decision, training=True, distribution=True,commercial=True,license="fixture",
                   rights_file=right.name,rights_sha256=digest(right))
        write(forms/"sources.json",sheet)
        selected = list(rows(forms/"rows.jsonl"))
        for row in selected if all_rows else selected[:1]:
            row.update(decision)
        (forms/"rows.jsonl").write_bytes(b"".join((compact(r)+"\n").encode() for r in selected))

    def test_plan_checks_both_evidence_files(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms)
        export(src,"corpus",forms,out)
        manifest = out/"review.json"
        plan_200m.reviewed(manifest,"corpus")
        for file in (out/"accepted.jsonl",out/"rights-1.bin",out/"source-1.txt"):
            data = file.read_bytes()
            file.write_bytes(data+b" ")
            with self.assertRaises(ValueError):
                plan_200m.reviewed(manifest,"corpus")
            file.write_bytes(data)

    def test_plan_binds_acceptance_to_selected_rows(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms, all_rows=True)
        export(src,"corpus",forms,out)
        manifest = out/"review.json"
        initial = manifest.read_bytes()
        for name, changes in (
            ("accepted", (("accepted", False), ("no_personal_data", False), ("id", "different"),
                          ("source", "other"), ("line", 2), ("reviewer", ""), ("selected_sha256", "0"*64))),
            ("corpus", (("text", "Changed after selection"), ("reviewed", False), ("human_reviewed", None))),
        ):
            file = out/(name+".jsonl")
            original = file.read_bytes()
            for field, value in changes:
                with self.subTest(file=name, field=field):
                    records = list(rows(file))
                    records[0][field] = value
                    file.write_bytes(b"".join((compact(r)+"\n").encode() for r in records))
                    doc = read(manifest)
                    if name == "accepted":
                        doc["selection"]["accepted_sha256"] = digest(file)
                    else:
                        doc["sha256"]["corpus"] = digest(file)
                    write(manifest,doc)
                    with self.assertRaises(ValueError):
                        plan_200m.reviewed(manifest,"corpus")
                    file.write_bytes(original)
                    manifest.write_bytes(initial)
        plan_200m.reviewed(manifest,"corpus")

    def test_plan_checks_selection_metadata(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms)
        export(src,"corpus",forms,out)
        manifest = out/"review.json"
        initial = manifest.read_bytes()
        for field in ("kind","counts","human_reviewed","original_notice"):
            with self.subTest(field=field):
                doc = read(manifest)
                source = doc["sources"]["sample"]
                if field == "kind":
                    doc["selection"]["candidate"]["kind"] = "sft"
                elif field == "counts":
                    doc["selection"]["counts"]["train"] += 1
                elif field == "human_reviewed":
                    source.pop(field)
                else:
                    source.update(original_notice="source-1.txt", original_notice_sha256="0"*64)
                write(manifest,doc)
                with self.assertRaises(ValueError):
                    plan_200m.reviewed(manifest,"corpus")
                manifest.write_bytes(initial)

    def test_plan_rejects_incomplete_run(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms)
        export(src,"corpus",forms,out)
        args = SimpleNamespace(run="unit",manifest=out/"review.json",sft_manifest=None,
                               stage="50000000",local_training=True)
        folder = self.root/args.run
        folder.mkdir()
        with patch.object(plan_200m,"OUTPUT",self.root), patch.object(plan_200m.subprocess,"run") as launch:
            with self.assertRaisesRegex(ValueError,"Prepare"):
                plan_200m.run(args)
            write(folder/"inventory.json",{})
            with patch.object(plan_200m,"check_inventory",return_value={"tokens":50000000}):
                with self.assertRaisesRegex(ValueError,"short by 1"):
                    plan_200m.run(args)
            with patch.object(plan_200m,"check_inventory",return_value={"tokens":200000001}):
                args.stage="200000000"
                with self.assertRaisesRegex(ValueError,"milestone"):
                    plan_200m.run(args)
                args.stage="sft"
                with self.assertRaisesRegex(ValueError,"100,000"):
                    plan_200m.run(args)
            launch.assert_not_called()

    def test_blank_template_cannot_export(self):
        src,forms,out = self.fixture("corpus")
        self.assertFalse(any(x["accepted"] for x in rows(forms/"rows.jsonl")))
        with self.assertRaisesRegex(ValueError,"No accepted"):
            export(src,"corpus",forms,out)
        self.assertFalse(out.exists())
        with self.assertRaises(FileExistsError):
            template(src,"corpus",forms)

    def test_selections_load_via_pilot_and_holdout(self):
        released = {}
        for kind in ("corpus","sft","holdout"):
            src,forms,out = self.fixture(kind)
            before = {f.name:digest(f) for f in src.iterdir()}
            self.simulate(forms,all_rows=kind=="sft")
            export(src,kind,forms,out)
            manifest = out/"review.json"
            plan_200m.reviewed(manifest,kind)
            released[kind] = manifest
            selected = out/(kind+".jsonl")
            self.assertEqual(digest(selected),review(manifest)["sha256"][kind])
            self.assertEqual(len(list(rows(selected))),3 if kind=="sft" else 1)
            self.assertTrue(all(row["reviewed"] for row in rows(selected)))
            self.assertEqual(before,{f.name:digest(f) for f in src.iterdir()})
            with self.assertRaises(FileExistsError):
                export(src,kind,forms,out)
        self.assertEqual(verify(released["corpus"],released["sft"])[1]["sft_test"],1)

    def test_source_rights_require_each_explicit_flag(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms)
        for name in ("accepted", *RIGHTS,"reviewer","reviewed_on","rights_file","rights_sha256"):
            doc = read(forms/"sources.json")
            doc["sources"]["sample"].pop(name)
            write(forms/"sources.json",doc)
            with self.subTest(key=name), self.assertRaises(ValueError):
                export(src,"corpus",forms,out)
            self.assertFalse(out.exists())
            self.simulate(forms)
        doc = read(forms/"sources.json")
        doc["sources"]["sample"]["license"]="CC-BY-NC-4.0"
        write(forms/"sources.json",doc)
        with self.assertRaisesRegex(ValueError,"Ineligible"):
            export(src,"corpus",forms,out)

    def test_tamper_and_partial_selection(self):
        src,forms,out = self.fixture("sft")
        self.simulate(forms)
        with self.assertRaisesRegex(ValueError,"incomplete split"):
            export(src,"sft",forms,out)
        self.simulate(forms,True)
        for file in (src/"notice.txt",forms/"simulated.txt",src/"sft.jsonl",src/"inventory.json"):
            original = file.read_bytes()
            file.write_bytes(original+b" ")
            with self.subTest(name=file.name), self.assertRaises(ValueError):
                export(src,"sft",forms,out)
            file.write_bytes(original)
        original = (forms/"rows.jsonl").read_bytes()
        for key, value in (("no_personal_data",False),("accepted",1),("sha256","0"*64),("id","forged")):
            selected = list(rows(forms/"rows.jsonl"))
            selected[0][key]=value
            (forms/"rows.jsonl").write_bytes(b"".join((compact(r)+"\n").encode() for r in selected))
            with self.subTest(key=key), self.assertRaises(ValueError):
                export(src,"sft",forms,out)
            (forms/"rows.jsonl").write_bytes(original)
            self.assertFalse(out.exists())

    def test_evidence_must_stay_local_and_destination_independent(self):
        src,forms,out = self.fixture("corpus")
        self.simulate(forms)
        with self.assertRaisesRegex(ValueError,"independent"):
            export(src,"corpus",forms,src/"out")
        for value in ("../notice.txt", "https://invalid.example/", "rows.jsonl", "missing.txt"):
            sheet = read(forms/"sources.json")
            sheet["sources"]["sample"]["rights_file"] = value
            write(forms/"sources.json",sheet)
            with self.subTest(file=value), self.assertRaises(ValueError):
                export(src,"corpus",forms,out)
            self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
