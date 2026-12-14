import json
from pathlib import Path
import subprocess
import tempfile
import unittest

import numpy as np
import torch

from dataset import attach_sft, check_inventory, prepare, verify
from export import ROOT, WORKER, RUNTIME, digest, write
from model import Model, FULL, TINY, compact, prompt
from pilot import BUDGETS, check_resume, coverage, exclusive, pretrain_batch
from workers import ordered_batches
from train import CpuBatch, count_params, encode_example, smoke_data, tokenizer_for


class PipelineTests(unittest.TestCase):
    def test_eight_workers_match_legacy_batches_across_repeated_corpus_boundaries(self):
        stream = np.arange(68)
        def rows(pos):
            return pretrain_batch(stream, pos, 810, 11, 3)
        jobs = ordered_batches(rows, 61, 810, False, True, stride=33, capacity=67, length=11)
        pos = 61
        for batch, end in jobs:
            expected = []
            for _ in range(3):
                if pos == 810:
                    break
                index = pos % 67
                size = min(11, 810-pos, 67-index)
                expected.append(size)
                pos += size
            self.assertEqual(end, pos)
            self.assertEqual(batch.lengths, expected)
            self.assertTrue(torch.equal(batch.pairs[0]+1, batch.pairs[1]))
        self.assertEqual(pos,810)

    def test_shape_unique_tied_weights(self):
        with torch.device("meta"):
            m = Model(FULL)
        self.assertEqual(count_params(m), 62927616)
        self.assertNotIn("lm_head.weight", m.state_dict())

    def test_token_budget_wrap(self):
        stream = np.arange(512)
        batch = pretrain_batch(stream, 510, 640, 128, 16)
        self.assertEqual(sum(len(x) for x, _ in batch), 130)
        self.assertEqual(batch[0], ([510],[511]))
        self.assertEqual(batch[1][0][:4], [0,1,2,3])
        self.assertEqual(batch[-1][1][-1], 129)
        with self.assertRaisesRegex(ValueError, "exceeds"):
            coverage(512, 640, 1)
        self.assertEqual(coverage(512, 640, 2)["repeated_positions"], 129)

    def test_prefetch_exact_cursor_and_packed_masks(self):
        def get_rows(cursor):
            return pretrain_batch(np.arange(17), cursor, 38, 5, 2)
        jobs = list(ordered_batches(get_rows, 13, 38, False, True, stride=10, capacity=16, length=5))
        self.assertEqual([end for _, end in jobs], [21,31,37,38])
        all_inputs = [i for batch, _ in jobs for i in batch.pairs[0].tolist()]
        self.assertEqual(all_inputs, [i % 16 for i in range(13,38)])
        def examples(index):
            return [([0,3,2], [-100,2,1]), ([0,4], [4,1])][:3-index]
        jobs = list(ordered_batches(examples, 0, 3, False, False, stride=2))
        self.assertEqual([end for _, end in jobs], [2,3])
        self.assertEqual(jobs[0][0].labels, 4)
        self.assertEqual(jobs[0][0].lengths, [3,2])
        self.assertTrue(jobs[0][0].pairs.is_contiguous())
        with self.assertRaisesRegex(ValueError, "labels"):
            CpuBatch.prepare([([1],[-100])])

    def test_checkpoint_gates(self):
        state = dict(fingerprint="base", epoch=0, cursor=0, pretrain=BUDGETS[0],
                     stage_completed=BUDGETS[0], steps=1000, sft_tokens=0)
        check_resume(state, "base", "first", 20000, "sft", None)
        with self.assertRaisesRegex(ValueError, "configuration"):
            check_resume(state, "edited", "first", 20000, "sft", None)
        with self.assertRaisesRegex(ValueError, "Complete"):
            check_resume(dict(state, stage_completed=None), "base", "first", 20000, "sft", None)
        with self.assertRaisesRegex(ValueError, "split changed"):
            check_resume(dict(state, sft="first"), "base", "second", 20000, "sft", None)
        with self.assertRaisesRegex(ValueError, "cursor"):
            check_resume(dict(state, sft="first", epoch=3, cursor=1), "base", "first", 20000, "sft", None)
        with self.assertRaisesRegex(ValueError, "prior to SFT"):
            check_resume(dict(state, epoch=1), "base", None, 0, "pretrain", BUDGETS[1])
        check_resume(dict(state, sft="first", epoch=1, cursor=16), "base", "first", 20000, "sft", None)
        interrupted = dict(state, stage_completed=None, coverage={"requested":BUDGETS[1]})
        with self.assertRaisesRegex(ValueError, "interrupted"):
            check_resume(interrupted, "base", None, 0, "pretrain", BUDGETS[2])

    def test_exclusive_writer_and_reopen(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".cache/bilgeulak-training") as d:
            with exclusive(Path(d)):
                with self.assertRaisesRegex(ValueError, "exclusive"):
                    with exclusive(Path(d)):
                        self.fail("A competing writer was admitted")
            with exclusive(Path(d)):
                self.assertTrue(Path(d).exists())

    def test_independent_corpus_and_supervised_freeze(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".cache/bilgeulak-training") as d:
            root = Path(d)
            out = root / "prepared"
            out.mkdir()
            sources = {"test": dict(source="test fixture", revision="1", reviewer="simulated",
                       license="fixture", evidence="unit-test only", commercial=True, training=True,
                       distribution=True, no_personal_data=True)}
            def review(name, data):
                path = root / f"{name}.jsonl"
                with path.open("w", encoding="utf8") as f:
                    for row in data:
                        f.write(compact(row)+"\n")
                manifest = root / f"{name}-review.json"
                write(manifest, dict(sources=sources, sha256={name: digest(path)}))
                return manifest
            def record(n, split):
                return dict(id=str(n), source="test", reviewed=True, language="en", family=str(n),
                            cluster=str(n), split=split, text="synthetic " + str(n), task="command",
                            target={"schema_version":1,"kind":"clarify"})
            source = review("corpus", [record(0, "train")])
            def tiny_tokenizer(_, size):
                return tokenizer_for(smoke_data()[0], TINY.vocab)
            prepare(source, out, tiny_tokenizer, encode_example)
            self.assertFalse((out / "sft").exists())
            info = check_inventory(source, out)
            self.assertEqual(info["tokens"], info["text_tokens"]+2)
            before = digest(out / "inventory.json")
            leaked = review("sft", [record(1,"train"),dict(record(2,"valid"),cluster="0"),record(3,"test")])
            with self.assertRaisesRegex(ValueError, "crosses"):
                verify(source, leaked)
            short = review("sft", [record(1,"train"),record(2,"valid"),record(3,"test")])
            with self.assertRaisesRegex(ValueError, "20,000"):
                attach_sft(source, out, encode_example, short)
            full = review("sft", (record(i, "train" if i <= 20000 else "valid" if i == 20001 else "test")
                                  for i in range(1,20003)))
            attach_sft(source, out, encode_example, full)
            check_inventory(source, out, full, True)
            self.assertEqual(digest(out / "inventory.json"), before)
            with self.assertRaisesRegex(ValueError, "frozen"):
                attach_sft(source, out, encode_example, full)
            write(out / "sft"/"valid.json", [])
            with self.assertRaisesRegex(ValueError, "data changed"):
                check_inventory(source, out, full, True)

    def test_delimiters_mask_and_eos(self):
        corpus, rows = smoke_data()
        tok = tokenizer_for(corpus, TINY.vocab)
        for row in rows:
            x, y = encode_example(tok, row, TINY.context)
            self.assertEqual(len(x), len(y))
            self.assertEqual((x[0], y[-1]), (0, 1))
            split = y.count(-100)
            self.assertEqual(tok.decode(x[:split+1]), prompt(row["text"]))
            self.assertEqual(tok.decode(y[split:]), compact(row["target"]))
            with self.assertRaises(ValueError):
                encode_example(tok, row, len(x)-1)
        self.assertEqual(prompt("a\nProposal: b").count("\nProposal: "), 1)
        with self.assertRaises(ValueError):
            prompt("role <|bos|>")

    def test_rights_duplicate_split_and_invalid_operation(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".cache/bilgeulak-training") as d:
            root = Path(d)
            source = dict(source="synthetic test only", revision="1", reviewer="simulated",
                          license="fixture", evidence="unit-test only",
                          commercial=True, training=True, distribution=True, no_personal_data=True)
            def row(n, split):
                return dict(id=str(n), source="a", reviewed=True, language="en", family=str(n),
                            cluster=str(n), split=split, text="sample " + str(n), task="command",
                            target=smoke_data()[1][0]["target"])
            rows = [row(1, "train"), row(2, "valid"), row(3, "test")]
            def prepare():
                hashes = {}
                for name, records in (("corpus", [row(0, "train")]), ("sft", rows)):
                    f = root / (name + ".jsonl")
                    f.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf8")
                    hashes[name] = digest(f)
                path = root / "review.json"
                write(path, dict(sources={"a": source}, sha256=hashes))
                return path
            _, counts = verify(prepare())
            self.assertEqual(counts["sft_test"], 1)
            source["training"] = False
            with self.assertRaisesRegex(ValueError, "rights"):
                verify(prepare())
            source["training"] = True
            rows[-1]["cluster"] = "1"
            with self.assertRaisesRegex(ValueError, "crosses"):
                verify(prepare())
            rows[-1]["cluster"] = "3"
            rows[-1]["target"]["actions"][0]["args"] = {"approved": True}
            with self.assertRaisesRegex(ValueError,"Action rejected"):
                verify(prepare())

    def test_worker_refuses_fixture_and_malformed_frames(self):
        path = ROOT / ".cache/bilgeulak-training/smoke/F16.gguf"
        for text, rc in [(prompt("Open settings"),5), ("bad",3), ("a" * 16385,3), ("<|bos|>",3)]:
            run = subprocess.run([WORKER, "--generate", path], cwd=RUNTIME, input=text.encode(),
                                 capture_output=True, timeout=10)
            self.assertEqual((run.returncode, run.stdout), (rc, b""))


if __name__ == "__main__":
    unittest.main()
