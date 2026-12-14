"""Integration checks for the pinned English train-only correction generator."""
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import unittest

from correction_data import COUNTS, TRAIN, generate, key


@unittest.skipUnless(TRAIN.is_file(), "Requires local V5 English training material")
class CorrectionData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = generate()

    def test_deterministic_counts(self):
        self.assertEqual(Counter(r["category"] for r in self.rows), COUNTS)
        self.assertEqual(len({key(r["text"]) for r in self.rows}), 20_000)
        for row, repeat in zip(self.rows, generate(), strict=True):
            self.assertEqual(row, repeat)

    def test_provenance(self):
        train = json.loads(TRAIN.read_bytes())
        prompts = {key(r["text"]) for r in train}
        original = {r["text"]: r for r in train}
        evidence = {json.dumps([r["context"], r["target"]]) for r in train if "context" in r}
        sources = Counter()
        replay = Counter()
        for row in self.rows:
            self.assertFalse(row.keys() - {"text", "target", "context", "category"})
            if row["category"] == "replay":
                source = original[row["text"]]
                replay[source["task"]] += 1
                self.assertEqual(row["target"], source["target"])
                self.assertEqual(row.get("context"), source.get("context"))
            else:
                self.assertNotIn(key(row["text"]), prompts)
                if row["category"] == "help_answer":
                    sources[row["target"]["sources"][0]["id"]] += 1
                    self.assertIn(json.dumps([row["context"], row["target"]]), evidence)
        self.assertEqual(set(replay), {r["task"] for r in train})
        self.assertEqual(len(sources), 8)
        self.assertEqual(set(sources.values()), {375})

    def test_query_copy(self):
        previous = {key(r["target"]["actions"][0]["args"]["query"])
                    for r in json.loads(TRAIN.read_bytes()) if r["task"] == "tabs.group_matching"}
        queries = set()
        for row in self.rows:
            if row["category"] == "group":
                query = row["target"]["actions"][0]["args"]["query"]
                self.assertEqual(re.findall(r'["\u201c]([^"\u201d]+)["\u201d]', row["text"]), [query])
                queries.add(key(query))
        self.assertGreater(len(queries - previous), 2000)

    def test_browser_registry_and_live_help_passages(self):
        root = Path(__file__).resolve().parents[2]
        result = subprocess.run(["node", "training/bilgeulak/check-targets.mjs", "-"], cwd=root,
                                input="".join(json.dumps(r) + "\n" for r in self.rows).encode(),
                                stdout=subprocess.PIPE, check=True)
        self.assertIn(b"20000 targets checked", result.stdout)


if __name__ == "__main__":
    unittest.main()
