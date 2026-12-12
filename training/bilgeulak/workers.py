"""CPU-only producer threads with ordered, bounded delivery to one training loop."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor

from train import CpuBatch

DATA_WORKERS = 8
CPU_THREADS = 8


def spans(capacity, pos, end, length, accum):
    """One update may end a sequence early at a corpus boundary."""
    if min(capacity, length, accum) <= 0 or not 0 <= pos <= end:
        raise ValueError("Invalid corpus or batch parameters")
    for _ in range(accum):
        if pos == end:
            return
        offset = pos % capacity
        n = min(length, end - pos, capacity - offset)
        yield offset, n
        pos += n


def ordered_batches(rows_from, start, end, cuda, token_cursor, *, workers=DATA_WORKERS,
                    stride, capacity=None, length=None):
    """Reserve whole updates in order. Only the consumer can commit a cursor."""
    if not 0 <= start <= end or stride < 1 or not 1 <= workers <= DATA_WORKERS:
        raise ValueError("Invalid batch schedule")
    if capacity is not None and (not token_cursor or not length or length < 1 or stride % length):
        raise ValueError("Expected a whole number of microbatches")
    if start == end:
        return

    def prepare(begin, stop):
        batch = CpuBatch.prepare(rows_from(begin), pin=cuda)
        actual = sum(batch.lengths) if token_cursor else len(batch.lengths)
        if begin + actual != stop:
            raise ValueError("Batch size does not match reserved cursor")
        return batch, stop

    # One future per lane. Fast producers cannot displace a slower earlier batch.
    lanes = [ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"data-{i}") for i in range(workers)]
    pending = deque()
    pos = start

    def submit(lane):
        nonlocal pos
        if pos >= end:
            return
        if capacity is None:
            stop = min(pos + stride, end)
        else:
            stop = pos + sum(n for _, n in spans(capacity, pos, end, length, stride // length))
        pending.append((lane, lane.submit(prepare, pos, stop)))
        pos = stop

    try:
        for lane in lanes:
            submit(lane)
        while pending:
            lane, future = pending.popleft()
            value = future.result()
            submit(lane)
            yield value
    finally:
        for _, future in pending:
            future.cancel()
        for lane in lanes:
            lane.shutdown(wait=True, cancel_futures=True)
