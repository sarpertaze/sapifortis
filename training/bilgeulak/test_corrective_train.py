"""Temporary CPU-only correction fixtures. No original run or held-out test data."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import torch

import corrective_train as c
from export import write
from train import smoke_data, tokenizer_for


def report(actions, exact):
    return dict(by_kind={"action": dict(correct=actions, count=18)}, exact=exact, count=50)


BASE = report(15, 25)


def trainer():
    return c.Trainer(torch.nn.Sequential(torch.nn.Embedding(32, 4), torch.nn.Linear(4, 32)), "cpu", c.LR)


class CorrectionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.enterContext(patch.multiple(c, OUTPUT=root, SOURCE=root / "source", OUT=root / "out",
                                         TOTAL=16, VALIDATE=4, SAVE=4))
        c.OUT.mkdir()
        c.SOURCE.mkdir()
        (c.SOURCE / "epoch-1.pt").touch()
        self.encoded = [([i], [i+1]) for i in range(16)]
        self.state = c.initial({}, BASE)
        self.eval = self.enterContext(patch.object(c, "evaluate", return_value=BASE))

    def test_preflight_only_and_manifest_checks(self):
        corpus, examples = smoke_data()
        tokenizer_for(corpus, 384).save(str(c.SOURCE / "tokenizer.json"))
        write(c.OUT / "train.json", examples * 2)
        (c.OUT / "correction_data.py").touch()
        self.enterContext(patch.object(c, "GENERATOR", c.OUT / "correction_data.py"))
        self.enterContext(patch.object(c, "PINS", {"epoch-1.pt": c.digest(c.SOURCE / "epoch-1.pt")}))
        manifest = dict(scope="local_correction_only", count=16, checks_passed=True,
                        generator_sha256=c.digest(c.OUT / "correction_data.py"),
                        train_sha256=c.digest(c.OUT / "train.json"))
        for key in manifest:
            write(c.OUT / "manifest.json", {**manifest, key: None})
            with self.assertRaisesRegex(ValueError, "manifest"):
                c.run(False)
        write(c.OUT / "manifest.json", manifest)
        with patch.object(c, "Trainer") as factory:
            c.run(False)
            factory.assert_not_called()
        self.assertFalse((c.OUT / ".writer.lock").exists())
        (c.SOURCE / "epoch-1.pt").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "original"):
            c.run(False)

    def test_selection_order_and_tie(self):
        self.eval.side_effect = [report(14, 30), BASE, report(16, 23), report(16, 24)]
        c.train_pass(trainer(), None, self.encoded, [], self.state)
        self.assertEqual(self.state["best_cursor"], 16)
        self.assertEqual(self.state["worse"], 0)
        self.assertEqual(c.read(c.OUT / "progress.json")["status"], "complete")
        self.assertTrue(c.best_file(self.state).is_file())

    def test_baseline_wins_and_early_stop_is_terminal(self):
        self.eval.return_value = report(14, 30)
        model = trainer()
        c.train_pass(model, None, self.encoded, [], self.state)
        state = model.load(c.OUT / "resume.pt")
        c.validate_resume(state, {}, BASE)
        c.train_pass(model, None, self.encoded, [], state)
        self.assertEqual(self.eval.call_count, 2)
        self.assertEqual(c.best_file(state), c.SOURCE / "epoch-1.pt")
        self.assertEqual(state["cursor"], 8)
        self.assertEqual(c.read(c.OUT / "progress.json")["status"], "early_stop")
        for update in ({"cursor": 9}, {"fingerprint": {"changed": True}}, {"worse": 0}):
            with self.assertRaises(ValueError):
                c.validate_resume({**state, **update}, {}, BASE)

    def test_pause_between_saves_resumes_exactly(self):
        self.enterContext(patch.multiple(c, VALIDATE=16, SAVE=8))
        model = trainer()
        reference = trainer()
        reference.model.load_state_dict(model.model.state_dict())
        pause = c.OUT / "pause.request"
        step = model.step

        def pause_after_step(batch):
            result = step(batch)
            pause.touch()
            return result

        with patch.object(model, "step", pause_after_step):
            c.train_pass(model, None, self.encoded, [], self.state)
        self.assertEqual(c.read(c.OUT / "progress.json")["status"], "paused")
        pause.unlink()
        restored = trainer()
        state = restored.load(c.OUT / "resume.pt")
        self.assertEqual(state["cursor"], 4)
        c.validate_resume(state, {}, BASE)
        c.train_pass(restored, None, self.encoded, [], state)
        for start in range(0, 16, 4):
            reference.step(self.encoded[start:start+4])
        for actual, expected in zip(restored.model.parameters(), reference.model.parameters()):
            self.assertTrue(torch.equal(actual, expected))
        self.assertEqual(state["steps"], 4)
        self.assertEqual(state["best_cursor"], 0)


if __name__ == "__main__":
    unittest.main()
