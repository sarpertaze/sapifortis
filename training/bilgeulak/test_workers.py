"""CPU-only tests for the ordered input pipeline, without constructing a model."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier, Event, Lock, get_ident
import unittest
from unittest.mock import patch

from workers import ordered_batches


class WorkerTests(unittest.TestCase):
    def test_eight_concurrent_producers_emit_in_cursor_order(self):
        rendezvous = Barrier(8, timeout=10)
        last_ready = Event()
        identities = {}
        finished = []
        lock = Lock()

        def produce(pos):
            with lock:
                identities[pos] = get_ident()
            rendezvous.wait()
            if pos == 0 and not last_ready.wait(10):
                raise AssertionError("Last producer did not overtake first")
            with lock:
                finished.append(pos)
            if pos == 7:
                last_ready.set()
            return [([pos], [pos + 1])]

        jobs = list(ordered_batches(produce, 0, 8, False, True, stride=1))
        self.assertEqual(len(set(identities.values())), 8)
        self.assertNotIn(get_ident(), identities.values())
        self.assertLess(finished.index(7), finished.index(0))
        self.assertEqual([(b.pairs.tolist(), c) for b, c in jobs],
                         [([[i], [i + 1]], i + 1) for i in range(8)])

    def test_token_resume_preserves_partial_final_batch(self):
        def produce(pos):
            stop = min(pos + 6, 104)
            return [(list(range(i, min(i + 3, stop))), list(range(i + 1, min(i + 3, stop) + 1)))
                    for i in range(pos, stop, 3)]

        def stream(start):
            return ordered_batches(produce, start, 104, False, True, workers=8, stride=6)

        with closing(stream(5)) as jobs:
            prefix = [next(jobs) for _ in range(3)]
        resumed = prefix + list(stream(prefix[-1][1]))
        self.assertEqual([end for _, end in resumed], [*range(11, 104, 6), 104])
        self.assertEqual(resumed[-1][0].lengths, [3])
        for row in (0, 1):
            self.assertEqual([x for batch, _ in resumed for x in batch.pairs[row].tolist()],
                             list(range(5 + row, 104 + row)))
        self.assertEqual(list(stream(104)), [])

    def test_supervised_resume_counts_examples_and_preserves_masks(self):
        examples = []
        for i in range(39):
            xs = list(range(i * 10, i * 10 + 2 + i % 6))
            ys = [-100 if j < i % len(xs) else x + 1 for j, x in enumerate(xs)]
            examples.append((xs, ys))

        def produce(pos):
            return examples[pos:pos + 4]

        start = 2
        for batch, cursor in ordered_batches(produce, start, len(examples), False, False, workers=8, stride=4):
            expected = examples[start:start + 4]
            self.assertEqual(cursor, start + len(expected))
            self.assertEqual(batch.pairs.device.type, "cpu")
            self.assertTrue(batch.pairs.is_contiguous())
            self.assertEqual(batch.lengths, [len(xs) for xs, _ in expected])
            self.assertEqual(batch.labels, sum(y != -100 for _, ys in expected for y in ys))
            self.assertEqual(batch.pairs.tolist(), [[x for pair in expected for x in pair[r]] for r in (0, 1)])
            start = cursor
        self.assertEqual(start, len(examples))

    def test_worker_failure_is_delivered_at_failed_cursor(self):
        fault = RuntimeError("row source failed")

        def produce(pos):
            if pos == 3:
                raise fault
            return [([pos], [pos + 1])]

        jobs = ordered_batches(produce, 0, 30, False, False, workers=8, stride=1)
        self.assertEqual([next(jobs)[1] for _ in range(3)], [1, 2, 3])
        with self.assertRaises(RuntimeError) as caught:
            next(jobs)
        self.assertIs(caught.exception, fault)
        self.assertEqual(list(jobs), [])

    def test_invalid_mask_propagates_from_cpu_preparation(self):
        with self.assertRaisesRegex(ValueError, "labels"):
            list(ordered_batches(lambda _: [([1, 2], [-100, -100])], 0, 1, False, False,
                                 workers=8, stride=1))

    def test_invalid_schedule_never_reads_input(self):
        for workers, start, end, stride in [(0, 0, 1, 1), (9, 0, 1, 1), (8, 0, 1, 0),
                                            (8, -1, 1, 1), (8, 2, 1, 1)]:
            with self.subTest(workers=workers, start=start, end=end, stride=stride):
                with self.assertRaises(ValueError):
                    list(ordered_batches(self.fail, start, end, False, True, workers=workers, stride=stride))

    def test_row_count_must_match_reserved_cursor(self):
        for by_token in (False, True):
            for n in (1, 3):
                with self.subTest(by_token=by_token, n=n):
                    with self.assertRaisesRegex(ValueError, "reserved cursor"):
                        list(ordered_batches(lambda _: [([1], [2])] * n, 0, 2, False, by_token,
                                             workers=8, stride=2))

    def test_early_close_bounds_read_ahead(self):
        for workers in (1, 8):
            with self.subTest(workers=workers):
                reads = []
                submitted = []
                lock = Lock()

                # Count queued jobs too, even those cancelled before their callbacks start.
                class CountingExecutor(ThreadPoolExecutor):
                    def submit(self, fn, /, *args, **kwargs):
                        job = super().submit(fn, *args, **kwargs)
                        submitted.append(job)
                        return job

                def produce(pos):
                    with lock:
                        reads.append(pos)
                    return [([pos], [pos + 1])]

                with patch("workers.ThreadPoolExecutor", CountingExecutor):
                    with closing(ordered_batches(produce, 13, 1013, False, True, workers=workers, stride=1)) as jobs:
                        self.assertEqual(next(jobs)[1], 14)
                        self.assertEqual(len(submitted), 1 + workers)
                self.assertTrue(all(job.done() for job in submitted))
                self.assertIn(13, reads)
                self.assertEqual(len(reads), len(set(reads)))
                self.assertTrue(set(reads) <= set(range(13, 14 + workers)), reads)


if __name__ == "__main__":
    unittest.main()
