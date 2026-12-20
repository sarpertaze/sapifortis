import { isDeepStrictEqual } from 'node:util';
import { collections, type Collection, type SyncRow } from '../../shared/cloud-sync.js';
export { createKey, seal, unseal, vaultId } from './sync-crypto.js';

type Clock = [string, number][];
type Entry = { id: string; clock: Clock; value: SyncRow['value'] | null; expired?: true };
type Snapshot = { version: 1; collection: Collection; device: string; records: Entry[] };
export type MergeRequest = {
  device: string;
  collection: Collection;
  local: SyncRow[];
  state?: unknown;
  remote: unknown[];
  resolve?: 'local' | 'remote';
};
export type MergeResult = { rows: SyncRow[]; state: unknown; outbound: unknown; conflicts: number; changed: boolean };

const historyLimit = 5000;
const maxRecords = 100_000;
const maxDevices = 256;

function valid(condition: unknown): asserts condition {
  if (!condition) throw Error('invalid');
}

function deviceId(value: unknown): asserts value is string {
  valid(typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/u.test(value));
}

function object(value: unknown): asserts value is Record<string, unknown> {
  valid(typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype);
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedClock(vector: Map<string, number>): Clock {
  valid(vector.size > 0 && vector.size <= maxDevices);
  return [...vector].sort(([a], [b]) => compare(a,b));
}

function clock(value: unknown): Clock {
  valid(Array.isArray(value) && value.length > 0 && value.length <= maxDevices);
  const vector = new Map<string, number>();
  for (const pair of value) {
    valid(Array.isArray(pair) && pair.length === 2);
    const [id, tick] = pair;
    deviceId(id);
    valid(!vector.has(id) && Number.isSafeInteger(tick) && tick > 0);
    vector.set(id, tick);
  }
  return sortedClock(vector);
}

function join(entries: Entry[], writer?: string): Clock {
  const vector = new Map<string, number>();
  for (const entry of entries) for (const [source, tick] of entry.clock) {
    vector.set(source, Math.max(tick, vector.get(source) ?? 0));
  }
  if (writer) {
    const tick = (vector.get(writer) ?? 0) + 1;
    valid(Number.isSafeInteger(tick));
    vector.set(writer, tick);
  }
  return sortedClock(vector);
}

function covers(left: Entry, right: Entry): boolean {
  let i = 0;
  for (const [actor, tick] of right.clock) {
    while (i < left.clock.length && left.clock[i][0] < actor) i++;
    if (left.clock[i]?.[0] !== actor || left.clock[i][1] < tick) return false;
  }
  return true;
}

// Snapshot values are plain JSON records. Keep secrets out of diagnostic text
// even on validation errors. Domain validation belongs to each store adapter.
function normalize(value: unknown, depth = 0): unknown {
  valid(depth <= 12);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    valid(Number.isFinite(value));
    return value;
  }
  if (Array.isArray(value)) return value.map(item => normalize(item, depth + 1));
  object(value);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    valid(!['__proto__', 'constructor', 'prototype'].includes(key));
    if (value[key] !== undefined) result[key] = normalize(value[key], depth + 1);
  }
  return result;
}

function record(value: unknown, collection: Collection): SyncRow['value'] {
  object(value);
  if (collection === 'zoom') valid(Object.keys(value).length === 1 && typeof value.level === 'number' &&
    Number.isInteger(value.level) && value.level >= 50 && value.level <= 250);
  if (collection === 'history') {
    valid(typeof value.visitedAt === 'number' && Number.isSafeInteger(value.visitedAt) && value.visitedAt >= 0);
  }
  return normalize(value) as SyncRow['value'];
}

function uniqueId(id: unknown, map: Map<string, unknown>): asserts id is string {
  valid(typeof id === 'string' && id.length > 0 && id.length <= 16_384 && !map.has(id));
}

function load(input: unknown, collection: Collection, writer?: string) {
  object(input);
  valid(input.version === 1 && input.collection === collection && (!writer || input.device === writer));
  deviceId(input.device);
  valid(Array.isArray(input.records) && input.records.length <= maxRecords);
  const entries = new Map<string, Entry>();
  for (const item of input.records) {
    object(item);
    uniqueId(item.id, entries);
    if (collection === 'zoom') valid(/^[a-f0-9]{64}$/.test(item.id));
    valid(item.expired === undefined || (collection === 'history' && item.expired === true && item.value === null));
    entries.set(item.id, { id: item.id, clock: clock(item.clock), value: item.value === null ? null : record(item.value, collection),
      ...(item.expired ? { expired: true } : {}) });
  }
  return entries;
}

function byRecent(a: Entry, b: Entry) {
  return Number(b.value!.visitedAt) - Number(a.value!.visitedAt) || compare(a.id, b.id);
}

function localDelta(request: MergeRequest, previous: Map<string, Entry>) {
  const result = new Map<string, Entry>();
  valid(Array.isArray(request.local) && request.local.length <= maxRecords);
  for (const item of request.local) {
    object(item);
    uniqueId(item.id, result);
    const old = previous.get(item.id);
    const value = record(item.value, request.collection);
    result.set(item.id, old && isDeepStrictEqual(old.value, value) ? old :
      { id: item.id, clock: join(old ? [old] : [], request.device), value });
  }
  const history = request.collection === 'history';
  valid(!history || result.size <= historyLimit);
  const cutoff = history && result.size === historyLimit ? [...result.values()].sort(byRecent).at(-1) : undefined;
  for (const [id, old] of previous) {
    if (result.has(id)) continue;
    if (old.value === null) result.set(id, old);
    else if (cutoff && byRecent(old, cutoff) > 0) {
      // Eviction only suppresses this specific old version. A revisit survives.
      result.set(id, { id, value: null, clock: old.clock, expired: true });
    } else result.set(id, { id, value: null, clock: join([old], request.device) });
  }
  return result;
}

// Remove dominated versions before choosing a winner. No relationship between
// wall clocks is assumed. Equal clocks with unequal contents indicate a fork.
function accumulate(options: Entry[], next: Entry) {
  for (let index = options.length - 1; index >= 0; --index) {
    const current = options[index];
    if (covers(current, next)) {
      if (covers(next, current)) {
        if (current.expired || next.expired) {
          valid((current.expired || current.value !== null) && (next.expired || next.value !== null));
          if (next.expired) options[index] = next;
        } else valid(isDeepStrictEqual(current.value, next.value));
      }
      return;
    }
    if (covers(next, current)) options.splice(index, 1);
  }
  options.push(next);
}

function combine(request: MergeRequest, options: Entry[], local?: Entry): { entry: Entry; conflict: boolean } {
  const first = options[0];
  if (options.length === 1) return { entry: first, conflict: false };
  const joined = join(options);
  if (request.collection === 'history') {
    const explicit = options.find(x => !x.expired && x.value === null);
    const winner = explicit ?? options.filter(x => x.value).sort((a,b) =>
      byRecent(a,b) || compare(JSON.stringify(a.value), JSON.stringify(b.value)))[0] ?? first;
    return { entry: { ...winner, clock: joined }, conflict: false };
  }
  const distinct = new Map(options.map(item => [JSON.stringify(item.value), item]));
  if (distinct.size === 1) return { entry: { ...first, clock: joined }, conflict: false };
  const here = local && distinct.get(JSON.stringify(local.value));
  if (!request.resolve) return { entry: here ?? first, conflict: true };
  if (!here || distinct.size !== 2) throw Error('conflict');
  const winner = request.resolve === 'local' ? here : [...distinct.values()].find(item => item !== here)!;
  return { entry: { ...winner, clock: join(options, request.device) }, conflict: false };
}

/** Pure preview. The caller must block all writes on unresolved conflicts, then
 * replay the same inputs for explicit resolution. Commit local state atomically
 * with data changes and keep a durable encrypted outbox until local file readback.
 */
export function merge(request: MergeRequest): MergeResult {
  const { device, collection, remote, resolve } = request;
  deviceId(device);
  valid(collections.includes(collection) && Array.isArray(remote) && remote.length <= maxDevices);
  valid(resolve === undefined || resolve === 'local' || resolve === 'remote');
  const previous = request.state === undefined ? new Map<string, Entry>() : load(request.state, collection, device);
  const local = localDelta(request, previous);
  const candidates = new Map<string, Entry[]>();
  for (const [id, entry] of local) candidates.set(id, [entry]);
  for (const peer of remote) {
    for (const [id, entry] of load(peer, collection)) {
      const options = candidates.get(id) ?? [];
      accumulate(options, entry);
      candidates.set(id, options);
      valid(candidates.size <= maxRecords);
    }
  }
  valid(candidates.size <= maxRecords);
  let conflicts = 0;
  const records: Entry[] = [];
  for (const [id, options] of candidates) {
    const item = combine(request, options, local.get(id));
    if (item.conflict) conflicts++;
    records.push(item.entry);
  }
  const active = records.filter(item => item.value !== null);
  if (collection === 'history' && active.length > historyLimit) {
    for (const entry of active.sort(byRecent).splice(historyLimit)) {
      entry.value = null;
      entry.expired = true;
    }
  }
  records.sort((a,b) => compare(a.id, b.id));
  const snapshot: Snapshot = { version: 1, collection, device, records };
  const changed = request.state === undefined || records.length !== previous.size ||
    records.some(item => !isDeepStrictEqual(previous.get(item.id), item));
  return { rows: active.map(({ id, value }) => ({ id, value: value! })), state: snapshot, outbound: snapshot, conflicts, changed };
}
