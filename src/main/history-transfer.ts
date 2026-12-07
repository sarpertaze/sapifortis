import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { HistoryEntry, HistorySource } from '../shared/contracts';
import { inspectTransferSource, readTransferFile, TransferSourceError } from './bookmark-file';
import { webUrl } from './policy';
import type { WindowsResources } from './windows-resources';

export const historyLimit = 5000;
export const historyFileLimit = 8 * 1024 * 1024;
const chromiumFileLimit = 64 * 1024 * 1024;
type Visit = Pick<HistoryEntry, 'url' | 'title' | 'visitedAt'>;

function visit(url: unknown, title: unknown, time: unknown): Visit | null {
  const address = typeof url === 'string' ? webUrl(url) : null;
  if (!address || typeof time !== 'number' || !Number.isSafeInteger(time) || time < 0 || time > 8_640_000_000_000_000) return null;
  const clean = new URL(address);
  clean.search = '';
  clean.hash = '';
  if (clean.href.length > 8192) return null;
  return { url: clean.href, title: typeof title === 'string'
    ? title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ').slice(0, 1024) : '', visitedAt: time };
}

function historyRows(value: unknown) {
  if (!value || typeof value !== 'object' || !('format' in value) || value.format !== 'sapifortis-history' ||
      !('version' in value) || value.version !== 1 || !('visits' in value) || !Array.isArray(value.visits)) {
    throw new TransferSourceError('missing');
  }
  if (value.visits.length > historyLimit) throw new TransferSourceError('limit');
  const visits: Visit[] = [];
  let rejected = 0;
  for (const item of value.visits) {
    const entry = item && typeof item === 'object' && !Array.isArray(item) ? visit(item.url, item.title, item.visitedAt) : null;
    if (entry) visits.push(entry);
    else ++rejected;
  }
  return { visits, rejected };
}

function chromiumRows(filename: string) {
  const uri = pathToFileURL(filename);
  uri.search = 'mode=ro&immutable=1';
  const connection = new DatabaseSync(uri.href, { readOnly: true, allowExtension: false, timeout: 0 });
  try {
    connection.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
    const table = connection.prepare('SELECT type FROM pragma_table_list WHERE schema = ? AND name = ?');
    if (['meta', 'urls', 'visits'].some((key) => table.get('main', key)?.type !== 'table')) throw new TransferSourceError('missing');
    const revision = connection.prepare('SELECT value FROM meta WHERE key = ?');
    if (String(revision.get('version')?.value) !== '70' || String(revision.get('last_compatible_version')?.value) !== '16') {
      throw new TransferSourceError('missing');
    }
    const columns = connection.prepare('SELECT name,pk FROM pragma_table_info(?)');
    if (!columns.all('urls').some((column) => column.name === 'id' && column.pk === 1)) throw new TransferSourceError('missing');
    const query = connection.prepare(`
      SELECT substr(u.url, 1, 8193) AS url, substr(u.title, 1, 1024) AS title, v.visit_time AS micros
      FROM visits AS v INDEXED BY visits_time_index CROSS JOIN urls AS u ON u.id=v.url
      WHERE u.hidden=0
      ORDER BY v.visit_time DESC LIMIT ?
    `);
    query.setReadBigInts(true);
    const rows = query.all(historyLimit + 1);
    const visits: Visit[] = [];
    let rejected = 0;
    for (const row of rows.slice(0, historyLimit)) {
      const micros = typeof row.micros === 'bigint' ? row.micros - 11_644_473_600_000_000n : -1n;
      const entry = visit(row.url, row.title, micros < 0n ? -1 : Number(micros / 1000n));
      if (entry) visits.push(entry);
      else ++rejected;
    }
    return { visits, rejected, capped: rows.length > historyLimit };
  } finally { connection.close(); }
}

export async function inspectHistorySource(source: HistorySource, selection: string, resources: WindowsResources) {
  if (source === 'json') {
    const { bytes, identity } = await readTransferFile(selection, '.json', historyFileLimit, resources);
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new TransferSourceError('missing'); }
    return { ...historyRows(raw), identity, capped: false };
  }
  const before = await inspectTransferSource(selection, chromiumFileLimit, resources, 'History');
  const history = chromiumRows(before.file);
  const after = await inspectTransferSource(selection, chromiumFileLimit, resources, 'History');
  if (after.identity !== before.identity) throw new TransferSourceError('changed');
  return { ...history, identity: before.identity + ':' + createHash('sha256').update(JSON.stringify(history)).digest('hex') };
}

const identityOf = (entry: Visit) => JSON.stringify([entry.url, entry.visitedAt]);

export function mergeHistory(existing: readonly HistoryEntry[], profile: string, incoming: readonly Visit[]) {
  const seen = new Set(existing.flatMap((row) => {
    const clean = row.profile === profile ? visit(row.url, row.title, row.visitedAt) : null;
    return clean ? [identityOf(clean)] : [];
  }));
  const added: HistoryEntry[] = [];
  let duplicates = 0;
  let skipped = 0;
  for (const entry of incoming) {
    const key = identityOf(entry);
    if (seen.has(key)) { ++duplicates; continue; }
    seen.add(key);
    if (existing.length + added.length >= historyLimit) { ++skipped; continue; }
    added.push({ ...entry, profile, id: randomUUID() });
  }
  return { added: added.length, duplicates, skipped,
    result: [...existing, ...added].sort((first, second) => second.visitedAt - first.visitedAt) };
}

export function exportHistory(entries: readonly HistoryEntry[], profile: string): Buffer {
  const visits = entries.flatMap((entry) => {
    const cleaned = entry.profile === profile ? visit(entry.url, entry.title, entry.visitedAt) : null;
    return cleaned ? [cleaned] : [];
  });
  return Buffer.from(JSON.stringify({ format: 'sapifortis-history', version: 1, visits }), 'utf8');
}
