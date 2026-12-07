import assert from 'node:assert/strict';
import test from 'node:test';
import { DownloadRateBudget } from '../src/main/download-rate';
import { parseAction } from '../src/main/policy';
import { defaultSettings, downloadLimitRange } from '../src/shared/contracts';

test('the byte budget absorbs a bounded burst and makes excess bytes wait', () => {
  const rate = new DownloadRateBudget(512, 0, 0);
  rate.sample(40, 16 * 1024);
  assert.equal(rate.hold, false);
  rate.sample(80, 512 * 1024);
  assert.equal(rate.hold, true);
  rate.holdForNextRead(256 * 1024);
  const wait = rate.waitMs;
  assert.ok(wait > 750 && wait < 850);
  rate.sample(80 + wait - 1, 512 * 1024);
  assert.ok(rate.waitMs > 0);
  rate.sample(80 + wait, 512 * 1024);
  assert.equal(rate.waitMs, 0);
});

test('inactive time cannot accrue unlimited permission to receive a burst', () => {
  const rate = new DownloadRateBudget(64, 0, 0);
  rate.sample(60_000, 0);
  rate.sample(60_000, 256 * 1024);
  assert.equal(rate.hold, true);
  assert.ok(rate.waitMs > 1900);
  rate.sample(60_001, 127 * 1024);
  assert.equal(rate.hold, true);
});

test('trusted IPC accepts off or a bounded integer rate and two engine choices', () => {
  assert.equal(defaultSettings.downloadLimitKiB, 0);
  assert.equal(defaultSettings.downloadEngine, 'sade');
  const parse = (patch: object) => parseAction({ type: 'settings', patch });
  for (const value of [0, downloadLimitRange.min, 1024, downloadLimitRange.max]) {
    assert.ok(parse({ downloadLimitKiB: value, downloadEngine: 'legacy' }));
  }
  for (const value of [null, -1, 63, 64.5, '1024', Infinity, downloadLimitRange.max + 1]) {
    assert.equal(parse({ downloadLimitKiB: value }), null);
  }
  assert.equal(parse({ downloadEngine: 'custom' }), null);
});
