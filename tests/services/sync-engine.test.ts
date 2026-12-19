import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createKey, merge, seal, unseal, vaultId, type MergeRequest } from '../../src/main/services/sync-engine.js';
import { journal } from '../../src/main/services/sync-local.js';

const a = { device: 'A', collection: 'passwords', remote: [] } as const;
const entry = (password: string) => ({ id: 'pair', value: { origin: 'https://test.invalid', username: 'fixture', password } });
function step(options: Partial<MergeRequest> = {}) {
  return merge({ ...a, local: [entry('synthetic-0')], remote: [], ...options });
}

test('sync v1 portable envelope fixture opens across implementations', () => {
  // Published synthetic vector in docs/SAPIFORTIS-SYNC-PROTOCOL.en.md.
  const key = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
  const encoded = 'U0ZTMSAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4_QEFCQ0RFRkdISUpLL24qmrWbajvjDpqP0nYp1QVZ1JMjhGRXwIPE51ayKg6zf9w8J1aZ8AsI6ogs-OGBqc_nAEH82MfhXHOJ-qMjwCyrD8_gqVbbwn4VN2Ml';
  assert.equal(vaultId(key), 'c6fc90d4204f4fe3aec41aeb1a35fbb4');
  assert.deepEqual(unseal(key, 'interoperability-fixture/1', Buffer.from(encoded, 'base64url')),
    { version: 1, collection: 'bookmarks', device: 'A', records: [] });
  for (const bad of [key + '=', key + ' ', key.slice(0, -1) + '9', key.slice(1), '']) {
    assert.throws(() => vaultId(bad), /key/);
  }
});

test('an independent Web Crypto reader opens a Windows snapshot in folder-v1 format', async () => {
  const key = createKey();
  const wire = { revision: 7, data: step().outbound };
  const file = 'sf1-' + vaultId(key) + '-A-passwords.bin';
  const context = JSON.stringify(['sapifortis', 1, 'microsoft', 'folder-v1', file]);
  const bytes = seal(key, context, wire);
  assert.throws(() => unseal(key, context.replace('folder-v1', 'folder-v2'), bytes), /invalid/);
  assert.throws(() => unseal(key, context.replace('microsoft', 'google'), bytes), /invalid/);
  assert.throws(() => unseal(key, context.replace('microsoft', 'local'), bytes), /invalid/);
  const subtle = webcrypto.subtle;
  const master = await subtle.importKey('raw', Buffer.from(key, 'base64url'), 'HKDF', false, ['deriveKey']);
  const material = await subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: bytes.subarray(4, 36),
    info: Buffer.from('Sapifortis Sync v1/AES-256-GCM'),
  }, master, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const compressed = await subtle.decrypt({
    name: 'AES-GCM', iv: bytes.subarray(36, 48), tagLength: 128,
    additionalData: Buffer.concat([bytes.subarray(0, 48), Buffer.from(context)]),
  }, material, bytes.subarray(48));
  assert.deepEqual(JSON.parse(inflateRawSync(Buffer.from(compressed)).toString('utf8')), wire);
});

test('context binding, randomization and authentication of every envelope field', () => {
  const key = createKey();
  const other = createKey();
  assert.notEqual(vaultId(key), vaultId(other));
  const context = 'google/folder-v1/vault-1/file-1';
  const data = { text: 'İzmir å ä ö — 🔒', records: [entry('synthetic-plaintext')] };
  const envelope = seal(key, context, data);
  assert.equal(envelope.includes('synthetic-plaintext'), false);
  assert.notDeepEqual(envelope, seal(key, context, data));
  const padded = Buffer.concat([Buffer.alloc(7), envelope, Buffer.alloc(9)]);
  assert.deepEqual(unseal(key, context, new Uint8Array(padded.buffer, padded.byteOffset + 7, envelope.length)), data);
  assert.throws(() => unseal(other, context, envelope), /invalid/);
  assert.throws(() => unseal(key, 'microsoft/folder-v1/vault-1/file-1', envelope), /invalid/);
  assert.throws(() => unseal(key, context + '2', envelope), /invalid/);
  assert.throws(() => unseal(key, context, envelope.subarray(1)), /invalid/);
  for (let i = 0; i < envelope.length; i++) {
    const corrupt = Buffer.from(envelope);
    corrupt[i] ^= 1;
    assert.throws(() => unseal(key, context, corrupt), /invalid/);
  }
});

test('first merge preserves unrelated items, suppresses duplicates and observes a remote delete exactly once', () => {
  const key = createKey();
  const source = step();
  const original = JSON.stringify(source);
  const restart = unseal(key, 'folder-v1/A', seal(key, 'folder-v1/A', source.outbound));
  const unrelated = { id: 'other', value: { username: 'other', password: 'fixture' } };
  const second = step({ device: 'B', local: [unrelated], remote: [restart, restart] });
  assert.equal(second.rows.length, 2);
  assert.equal(second.conflicts, 0);
  assert.equal(JSON.stringify(source), original);
  const back = step({ state: restart, remote: [second.outbound] });
  assert.equal(back.changed, true);
  const replay = step({ state: back.state, local: [...back.rows].reverse(), remote: [second.outbound, restart] });
  assert.equal(replay.changed, false);
  const removed = step({ state: back.state, local: [unrelated] });
  const applied = step({ device: 'B', local: second.rows, state: second.state, remote: [removed.outbound, restart] });
  assert.deepEqual(applied.rows, [unrelated]);
  const repeat = step({ device: 'B', local: [unrelated], state: applied.state, remote: [restart] });
  assert.equal(repeat.changed, false);
  assert.deepEqual(repeat.rows, [unrelated]);
  assert.deepEqual(step({ device: 'B', local: [unrelated], state: applied.state }).rows, [unrelated]);
});

test('encrypted pending checkpoint survives restart and rejects an obsolete local readback', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'sapifortis-sync-journal-'));
  const file = path.join(root, 'synthetic.sqlite');
  let db = new DatabaseSync(file);
  try {
    const key = createKey();
    const name = 'folder-v1/vault/passwords';
    const before = seal(key, name, step().state);
    journal(db, 'A').save({ name, bytes: before });
    assert.equal(journal(db, 'B').read(name), undefined);
    const next = seal(key, name, step({ state: unseal(key, name, before), local: [entry('synthetic-next')] }).state);
    db.exec('BEGIN');
    journal(db, 'A').save({ name, bytes: next });
    db.exec('ROLLBACK');
    db.close();
    db = new DatabaseSync(file);
    const resumed = journal(db, 'A');
    assert.deepEqual(resumed.read(name), { bytes: before, pending: true });
    resumed.save({ name, bytes: next });
    assert.throws(() => resumed.ack(name, before), /changed/);
    assert.equal(resumed.read(name)?.pending, true);
    resumed.ack(name, next);
    assert.deepEqual(resumed.read(name), { bytes: next, pending: false });
  } finally {
    db.close();
    unlinkSync(file);
    rmdirSync(root);
  }
});

test('two isolated manual peers can exchange folder-v1 files using each storage label', () => {
  for (const label of ['local', 'google', 'microsoft']) {
    const key = createKey();
    const file = (device: string) => 'sf1-' + vaultId(key) + '-' + device + '-passwords.bin';
    const context = (id: string) => JSON.stringify(['sapifortis', 1, label, 'folder-v1', file(id)]);
    const send = (device: string, data: unknown) => seal(key, context(device), { revision: 1, data });
    const open = (device: string, bytes: Buffer) =>
      (unseal(key, context(device), bytes) as { data: unknown }).data;
    const a = step();
    const savedA = send('A', a.outbound);
    const b = step({ device: 'B', local: [], remote: [open('A', savedA)] });
    assert.deepEqual(b.rows, a.rows);
    const editB = step({ device: 'B', state: b.state, local: [entry('synthetic-b')] });
    const savedB = send('B', editB.outbound);
    const receivedA = step({ state: a.state, local: a.rows, remote: [open('B', savedB)] });
    assert.equal(receivedA.conflicts, 0);
    assert.deepEqual(receivedA.rows, editB.rows);
    assert.throws(() => open('A', savedB), /invalid/);
  }
});

test('concurrent secret edits and deletes require explicit resolution without mutating either input', () => {
  const initial = step();
  const peer = step({ device: 'B', local: [], remote: [initial.outbound] });
  for (const theirs of [[entry('synthetic-right')], []]) {
    const remote = step({ device: 'B', state: peer.state, local: theirs });
    const request = { state: initial.state, local: [entry('synthetic-left')], remote: [remote.outbound] };
    const before = JSON.stringify(request);
    assert.equal(step(request).conflicts, 1);
    assert.equal(JSON.stringify(request), before);
    for (const resolve of ['local', 'remote'] as const) {
      const result = step({ ...request, resolve });
      assert.equal(result.conflicts, 0);
      assert.deepEqual(result.rows, resolve === 'local' ? request.local : theirs);
      const converged = step({ device: 'B', local: theirs, state: remote.state, remote: [initial.outbound, result.outbound] });
      assert.deepEqual(converged.rows, result.rows);
      assert.equal(converged.conflicts, 0);
    }
  }
});

test('three incompatible versions and forked writer identity fail closed', () => {
  const b = step({ device: 'B', local: [entry('synthetic-b')] });
  const c = step({ device: 'C', local: [entry('synthetic-c')] });
  const remote = [b.outbound, c.outbound];
  assert.equal(step({ remote }).conflicts, 1);
  assert.throws(() => step({ remote, resolve: 'remote' }), /conflict/);
  assert.throws(() => step({ remote: [step({ local: [entry('fork')] }).outbound] }), /invalid/);
});

test('same-value concurrent edits converge independently of peer order and field order', () => {
  const x = step({ device: 'X' });
  const y = step({ device: 'Y' });
  const z = step({ device: 'Z', local: [{ id: 'pair', value: { password: 'synthetic-0', username: 'fixture', origin: 'https://test.invalid' } }] });
  const one = step({ local: [], remote: [x.outbound, y.outbound, z.outbound] });
  const two = step({ local: [], remote: [z.outbound, x.outbound, y.outbound, y.outbound] });
  assert.equal(one.conflicts, 0);
  assert.equal(one.rows.length, 1);
  assert.deepEqual(one, two);
});

test('stable folder and bookmark identity survive move, peer restart and repeated delivery', () => {
  const folder = { id: 'f', value: { kind: 'folder', title: 'Root' } };
  const child = { id: 'c', value: { kind: 'folder', title: 'Nested', parent: 'f' } };
  const link = { id: 'b', value: { kind: 'bookmark', url: 'https://example.invalid/', parent: 'c' } };
  const start = step({ collection: 'bookmarks', local: [folder, child, link] });
  const peer = step({ collection: 'bookmarks', device: 'B', remote: [start.outbound], local: [] });
  const moved = { id: 'b', value: { ...link.value, parent: 'f' } };
  const edit = step({ collection: 'bookmarks', device: 'B', state: peer.state, local: [folder, child, moved] });
  const end = step({ collection: 'bookmarks', local: start.rows, state: start.state, remote: [edit.outbound, peer.outbound] });
  assert.equal(end.rows.length, 3);
  assert.deepEqual(end.rows.find(item => item.id === 'b'), moved);
});

test('history retains the latest 5000, only expires a version and prevents stale resurrection', () => {
  const visit = (index: number, visitedAt = index) => ({ id: String(index), value: { visitedAt, title: 'fixture' } });
  const init = Array.from({ length: 5000 }, (_, index) => visit(index));
  const start = step({ collection: 'history', local: init });
  const next = step({ collection: 'history', local: [...init.slice(1), visit(5000)], state: start.state });
  assert.equal(next.rows.length, 5000);
  assert.ok(!next.rows.some(row => row.id === '0'));
  const state = next.state as { records: { id: string; expired?: true }[] };
  assert.equal(state.records.find(item => item.id === '0')?.expired, true);
  const trimmed = step({ collection: 'history', local: next.rows.filter(row => row.id !== '1'), state: next.state, remote: [start.outbound] });
  assert.equal(trimmed.rows.length, 4999);
  const fresh = step({ collection: 'history', device: 'B', local: [visit(0, 9000)] });
  const full = step({ collection: 'history', local: trimmed.rows, state: trimmed.state, remote: [fresh.outbound, start.outbound] });
  assert.equal(full.rows.length, 5000);
  assert.deepEqual(full.rows.find(row => row.id === '0'), visit(0, 9000));
  const older = step({ collection: 'history', device: 'C', local: [visit(0, 2)] });
  const merged = step({ collection: 'history', local: [], remote: [fresh.outbound, older.outbound] });
  assert.deepEqual(merged.rows, [visit(0, 9000)]);
});

test('cross-device state, foreign category, broken vectors and ambiguous local ids are rejected', () => {
  const { state } = step();
  assert.throws(() => step({ device: 'B', state }), /invalid/);
  assert.throws(() => step({ collection: 'addresses', remote: [state] }), /invalid/);
  assert.throws(() => step({ remote: [{ version: 2 }] }), /invalid/);
  assert.throws(() => step({ local: [entry('a'), entry('b')] }), /invalid/);
  assert.throws(() => step({ local: [{ id: 'x', value: JSON.parse('{"__proto__":{"polluted":true}}') }] }), /invalid/);
  for (const bad of [[], [['A', -2]], [['B', 3], ['B', 3]], [['A', Number.MAX_SAFE_INTEGER + 1]]]) {
    const snapshot = { version: 1, device: 'B', collection: 'passwords', records: [{ ...entry('x'), clock: bad }] };
    assert.throws(() => step({ remote: [snapshot] }), /invalid/);
  }
});
