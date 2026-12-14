"""Small CPU fixtures only. Never write to a real experiment."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import torch
import migrate_workers as migration


class MigrationTests(unittest.TestCase):
    def test_existing_target_never_replaced(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(migration, "TARGET", Path(directory)):
            with self.assertRaisesRegex(ValueError, "absent destination"):
                migration.migrate()

    def test_archive_and_live_sources_must_match(self):
        pins = dict.fromkeys(("pilot.py", "train.py", "model.py", "dataset.py"), "old")
        with patch.object(migration, "digest", return_value="changed"):
            with self.assertRaisesRegex(ValueError, "Archive changed"):
                migration.check_code(pins)
        with patch.object(migration, "digest", return_value="old"):
            with self.assertRaisesRegex(ValueError, "Unapproved code"):
                migration.check_code(pins)

    def test_reject_supervised_or_incomplete_state(self):
        n = migration.POSITIONS
        state = dict(pretrain=n, stage_completed=n, steps=1460, coverage=migration.coverage(n+1, n, 1),
                     epoch=0, cursor=0, sft_tokens=0)
        for change in (dict(sft="split"), dict(sft_tokens=1), dict(stage_completed=None), dict(steps=1459)):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "without SFT"):
                migration.validate({"state": state | change})

    def test_reject_optimizer_and_rng_drift(self):
        checkpoint = dict(optimizer={"state": {0: torch.ones(2)}}, rng=torch.zeros(5))
        migration.compare(checkpoint, checkpoint.copy())
        for change in (dict(optimizer={"state": {0: torch.zeros(2)}}), dict(rng=torch.zeros(5).long())):
            with self.assertRaisesRegex(ValueError, "tensor changed"):
                migration.compare(checkpoint, checkpoint | change)
