import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPasswordCsv, maxPasswordCsvBytes, parsePasswordCsv } from '../../src/main/services/password-csv.js';

test('password CSV preserves UTF-8, commas, quotes and leading symbols', () => {
  const entries = [{ url: 'https://example.invalid', username: 'Örnek, kullanıcı', password: ' =test,"synthetic"' }];
  const file = Buffer.from('\uFEFF' + formatPasswordCsv(entries));
  assert.deepEqual(parsePasswordCsv(file), { entries, invalid: 0 });
});

test('password CSV accepts reordered columns and counts malformed rows', () => {
  const csv = 'username,notes,password,website\r\n' +
    'sample,"line one\r\nline two",synthetic,https://example.invalid\r\n' +
    '"bad"tail,,synthetic,https://example.invalid\r\n' +
    'missing-cell,second-column\r\n';
  assert.deepEqual(parsePasswordCsv(Buffer.from(csv)), {
    entries: [{ url: 'https://example.invalid', username: 'sample', password: 'synthetic' }], invalid: 2,
  });
  assert.throws(() => parsePasswordCsv(Buffer.from('url,username,password,password\r\n')), /needs URL/u);
  assert.throws(() => parsePasswordCsv(Buffer.from([0xff])), /UTF-8/u);
  assert.throws(() => parsePasswordCsv(new Uint8Array(maxPasswordCsvBytes + 1)), /12 MiB/u);
});
