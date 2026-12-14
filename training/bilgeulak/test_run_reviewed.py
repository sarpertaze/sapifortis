"""Synthetic stage transitions only. No trainer, real dataset or GPU is used."""
from argparse import Namespace
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import torch

from export import digest, write
import run_reviewed as runner
from run_reviewed import pilot, plan


class CoordinatorTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.out = self.base / "synthetic"
        self.args = Namespace(run=self.out.name, manifest=self.base / "base.json",
                              sft_manifest=self.base / "supervised.json", local_training=True)
        for path in (self.args.manifest, self.args.sft_manifest):
            write(path, {})
        self.counts = dict(corpus_train=2, sft_train=100000, sft_valid=4, sft_test=5)
        self.capacity = 200000001
        self.calls = []
        self.enterContext(redirect_stdout(StringIO()))
        self.enterContext(patch.object(plan, "OUTPUT", self.base))
        self.review = self.enterContext(patch.object(plan, "reviewed"))
        self.enterContext(patch.object(plan, "verify", return_value=({}, self.counts)))
        self.inventory = self.enterContext(patch.object(plan, "check_inventory", return_value={"tokens": self.capacity}))
        self.dispatch = self.enterContext(patch.object(plan, "run", side_effect=self.advance))

    def save(self):
        torch.save(dict(state=self.state), self.out / "resume.pt")

    def advance(self, args):
        self.assertTrue(args.local_training)
        stage = args.stage
        self.calls.append(stage)
        if stage == "prepare":
            self.out.mkdir()
            write(self.out / "inventory.json", {})
            self.state = dict(fingerprint=dict(inventory=digest(self.out / "inventory.json")),
                              pretrain=0, steps=0, epoch=0, cursor=0, sft_tokens=0)
        elif stage.isdigit():
            n = int(stage)
            self.state.update(pretrain=n, stage_completed=n, coverage=pilot.coverage(self.capacity, n, 1))
            self.save()
            write(self.out / f"pretrained-{n}.json", self.state)
        elif stage == "attach-sft":
            (self.out / "sft").mkdir()
            write(self.out / "sft/inventory.json", dict(counts=self.counts))
        elif stage == "sft":
            self.state["sft"] = digest(self.out / "sft/inventory.json")
            for i in range(self.state["epoch"] + 1, 4):
                self.state.update(epoch=i, cursor=0, sft_tokens=i * 500000)
                self.save()
                torch.save(dict(state=self.state), self.out / f"epoch-{i}.pt")
                write(self.out / f"valid-epoch-{i}.json", dict(count=4))
        elif stage == "evaluate":
            for name in ("test-results.json", "model.safetensors", "parity.json",
                         "F16.gguf", "Q8_0.gguf", "Q5_K_M.gguf", "Q4_K_M.gguf"):
                write(self.out / name, dict(count=5))
            files = {f.name: digest(f) for f in self.out.iterdir() if f.is_file()}
            write(self.out / "research-only.json", dict(state=self.state, qualified=False, files=files))
        else:
            self.fail(stage)

    def stage(self, stage):
        self.advance(Namespace(stage=stage, local_training=True))

    def test_dry_and_invalid_input(self):
        self.args.local_training = False
        self.assertEqual(runner.coordinate(self.args), "prepare")
        self.assertFalse(self.out.exists())
        self.assertEqual(self.review.call_count, 2)
        self.args.local_training = True
        self.counts["sft_train"] -= 1
        with self.assertRaisesRegex(ValueError, "100,000"):
            runner.coordinate(self.args)
        self.review.side_effect = ValueError("unreviewed")
        with self.assertRaisesRegex(ValueError, "unreviewed"):
            runner.coordinate(self.args)
        self.args.run = "localDec12"
        with self.assertRaisesRegex(ValueError, "separate"):
            runner.coordinate(self.args)
        self.dispatch.assert_not_called()

    def test_full_sequence_and_idempotence(self):
        self.assertEqual(runner.coordinate(self.args), "complete")
        self.assertEqual(runner.coordinate(self.args), "complete")
        self.assertEqual(self.calls, ["prepare", "50000000", "100000000", "200000000", "attach-sft", "sft", "evaluate"])
        write(self.out / "F16.gguf", {})
        with self.assertRaisesRegex(ValueError, "artifact"):
            runner.coordinate(self.args)

    def test_interruption_and_pause(self):
        self.stage("prepare")
        self.stage("50000000")
        self.state.update(pretrain=55000000, stage_completed=None, coverage=pilot.coverage(self.capacity, 100000000, 1))
        self.save()
        self.dispatch.side_effect = lambda _: (self.out / "pause.request").touch()
        self.assertEqual(runner.coordinate(self.args), "paused")
        self.assertEqual(self.dispatch.call_args.args[0].stage, "100000000")
        self.assertEqual(runner.coordinate(self.args), "paused")
        self.dispatch.assert_called_once()

    def test_insufficient_and_uncommitted(self):
        self.stage("prepare")
        self.inventory.return_value = {"tokens": 200000000}
        with self.assertRaisesRegex(ValueError, "short by 1"):
            runner.coordinate(self.args)
        self.inventory.return_value = {"tokens": self.capacity}
        self.dispatch.side_effect = None
        with self.assertRaisesRegex(ValueError, "without a committed"):
            runner.coordinate(self.args)
        self.dispatch.assert_called_once()

    def test_skipped_milestone(self):
        self.stage("prepare")
        self.stage("100000000")
        with self.assertRaisesRegex(ValueError, "Non-contiguous"):
            runner.coordinate(self.args)
        self.dispatch.assert_not_called()

    def test_reissue_only_matching_missing_marker(self):
        self.stage("prepare")
        self.state.update(pretrain=50000000, stage_completed=50000000, coverage=pilot.coverage(self.capacity, 50000000, 1))
        self.save()
        self.assertEqual(runner.next_stage(self.args, self.counts), "50000000")
        self.state.update(pretrain=100000000, stage_completed=100000000)
        self.save()
        with self.assertRaisesRegex(ValueError, "milestone"):
            runner.coordinate(self.args)
        self.dispatch.assert_not_called()

    def test_supervised_resume(self):
        for stage in ("prepare", "50000000", "100000000", "200000000", "attach-sft"):
            self.stage(stage)
        self.state.update(sft=digest(self.out / "sft/inventory.json"), epoch=1, cursor=32)
        self.save()
        torch.save(dict(state=self.state), self.out / "epoch-1.pt")
        with self.assertRaisesRegex(ValueError, "validation"):
            runner.coordinate(self.args)
        write(self.out / "valid-epoch-1.json", dict(count=4))
        self.assertEqual(runner.coordinate(self.args), "complete")
        self.assertEqual(self.calls[-2:], ["sft", "evaluate"])


if __name__ == "__main__":
    unittest.main()
