import assert from 'node:assert/strict';
import type { DownloadItem } from 'electron';
import { test } from 'node:test';
import { enableSadeDownload, parseSadeDownloadState, supportsSadeDownloads } from '../src/main/sade-download';

test('the stock runtime does not attempt to arm the native engine', () => {
  let attempted = false;
  const item = {
    setSadeEnabled() { attempted = true; return true; },
    getSadeState() { return { adaptive: false, segments: [], activeRequests: null }; },
  } as unknown as DownloadItem;
  assert.equal(supportsSadeDownloads(), false);
  assert.equal(enableSadeDownload(item), false);
  assert.equal(attempted, false);
});

test('adaptive download telemetry preserves unknown sizes and orders checked byte slices', () => {
  const original = { offset: 0, received: 5, total: 10 };
  const following = { offset: 10, received: 2, total: null };
  assert.deepEqual(parseSadeDownloadState({ adaptive: true, segments: [following, original], activeRequests: 2 }), {
    activeRequests: 2, segments: [original, following],
  });
  assert.deepEqual(parseSadeDownloadState({ adaptive: true, segments: [], activeRequests: null }), {
    activeRequests: null, segments: [],
  });
});

test('fallback and malformed native states never manufacture active requests or coverage', () => {
  const valid = { adaptive: true, activeRequests: 1, segments: [{ offset: 0, received: 7, total: 10 }] };
  const invalid = [
    { ...valid, adaptive: false }, { ...valid, activeRequests: 33 }, { ...valid, activeRequests: 1.5 },
    { ...valid, segments: Array.from({ length: 33 }, () => valid.segments[0]) },
    { ...valid, segments: [{ offset: Number.MAX_SAFE_INTEGER, received: 1, total: null }] },
    { ...valid, segments: [{ offset: 0, received: 11, total: 10 }] },
    { ...valid, segments: [{ offset: 0, received: 0, total: 0 }] },
    { ...valid, segments: [...valid.segments, { offset: 6, received: 0, total: 10 }] },
  ];
  for (const value of invalid) assert.equal(parseSadeDownloadState(value), undefined);
});
