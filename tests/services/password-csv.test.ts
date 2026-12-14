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

test('localized CSV handles Excel separators and Unicode without changing password bytes', () => {
  const csv = 'sep=;\r\nWeb sitesi;Kullan\u0131c\u0131 ad\u0131;\u015eifre;Not\r\n' +
    'https://site.invalid;demo;"  a;""b,\u015f  ";nullable\r\n';
  const entries = [{ url: 'https://site.invalid', username: 'demo', password: '  a;"b,\u015f  ' }];
  for (const bytes of [Buffer.from(csv), Buffer.from('\ufeff' + csv, 'utf16le'), Buffer.from('\ufeff' + csv, 'utf16le').swap16()]) {
    assert.deepEqual(parsePasswordCsv(bytes), { entries, invalid: 0 });
  }
});

test('CSV accepts browser and manager headers, rejects ambiguous password columns', () => {
  for (const header of ['URL,Username,Password,Note', 'login_uri,login_username,login_password,notes',
    'Webbplats,Anv\u00e4ndarnamn,L\u00f6senord,note']) {
    for (const separator of [',', ';', '\t']) {
      const csv = header.replaceAll(',', separator) + '\n' + ['https://site.invalid', '', 'abc'].join(separator);
      assert.deepEqual(parsePasswordCsv(Buffer.from(csv)), {
        entries: [{ url: 'https://site.invalid', username: '', password: 'abc' }], invalid: 0 });
    }
  }
  assert.throws(() => parsePasswordCsv(Buffer.from('url;username;password;parola\n')), /needs URL/u);
});
