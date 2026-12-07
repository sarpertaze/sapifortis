import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { AssetTransferRoute } from '../shared/model-hub';

export type AssetFetch = (url: URL, options: RequestInit) => Promise<Response>;
export class AssetError extends Error {
  constructor(message: string, readonly httpStatus?: number) { super(message); }
}

export async function regularFile(path: string) {
  try {
    const file = await lstat(path);
    if (!file.isFile()) throw new AssetError('Storage contains an unexpected file type.');
    return file;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function openChecked(path: string, flags: 'r' | 'r+') {
  const before = await regularFile(path);
  if (!before) throw new AssetError('The local file is unavailable.');
  const handle = await open(path, flags);
  try {
    const after = await handle.stat();
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size) {
      throw new AssetError('The local file changed while it was opened.');
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function hashRegularFile(path: string, ceiling: number, signal?: AbortSignal): Promise<{ size: number; sha256: string }> {
  const handle = await openChecked(path, 'r');
  const hash = createHash('sha256');
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, size);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > ceiling) throw new AssetError('The file exceeds the verified size.');
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return { size, sha256: hash.digest('hex') };
}

export async function readBoundedFile(path: string, maximumBytes: number): Promise<Buffer> {
  const handle = await openChecked(path, 'r');
  try {
    const { size } = await handle.stat();
    if (size > maximumBytes) throw new AssetError('The file exceeds the supported size.');
    const bytes = Buffer.alloc(size + 1);
    let position = 0;
    while (position < bytes.length) {
      const { bytesRead } = await handle.read(bytes, position, bytes.length - position, position);
      if (bytesRead === 0) break;
      position += bytesRead;
    }
    if (position !== size) throw new AssetError('The file changed while it was read.');
    return bytes.subarray(0, position);
  } finally {
    await handle.close();
  }
}

export const huggingFaceAssetHosts = new Set([
  'huggingface.co', 'us.aws.cdn.hf.co', 'eu.aws.cdn.hf.co',
  'cas-bridge.xethub.hf.co', 'cdn-lfs.huggingface.co', 'cdn-lfs-us-1.huggingface.co',
  'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co',
]);

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export async function fetchApprovedAsset(
  url: URL, hosts: ReadonlySet<string>, request: RequestInit, fetcher: AssetFetch,
): Promise<Response> {
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.has(url.hostname)) {
      throw new AssetError('The distributor redirected to an unapproved destination.');
    }
    const response = await fetcher(url, { ...request, credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer' });
    if (!redirectStatuses.has(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) throw new AssetError('The distributor returned an invalid redirect.');
    url = new URL(location, url);
  }
  throw new AssetError('The distributor returned too many redirects.');
}

function strongEtag(value: unknown): value is string {
  return typeof value === 'string' && /^"[\x21\x23-\x7e]{1,254}"$/.test(value);
}

interface ResumeRecord {
  artifactId: string;
  validator: string;
}

async function readResume(path: string, artifactId: string): Promise<ResumeRecord | undefined> {
  try {
    const value: unknown = JSON.parse((await readBoundedFile(path, 2_048)).toString('utf8'));
    if (typeof value !== 'object' || value === null) return undefined;
    const record = value as Partial<ResumeRecord>;
    if (record.artifactId === artifactId && strongEtag(record.validator)) {
      return { artifactId, validator: record.validator };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function writeResume(path: string, record: ResumeRecord): Promise<void> {
  const temporary = `${path}-${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(record), { encoding: 'utf8', flag: 'wx', mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export interface AssetTransfer {
  url: URL;
  hosts: ReadonlySet<string>;
  artifactId: string;
  expectedBytes: number;
  partial: string;
  fetch: AssetFetch;
  route: AssetTransferRoute;
  limitKiB: number;
  signal: AbortSignal;
  progress: (receivedBytes: number, route: AssetTransferRoute) => void;
}

export function assetResumeFile(partial: string): string {
  return `${partial}.resume.json`;
}

export async function transferAsset(transfer: AssetTransfer): Promise<void> {
  const { url, hosts, artifactId, expectedBytes, partial, route, signal: cancelled, limitKiB, progress } = transfer;
  const recordPath = assetResumeFile(partial);
  const found = await regularFile(partial);
  if (found?.size === expectedBytes) return;
  const record = found && found.size < expectedBytes ? await readResume(recordPath, artifactId) : undefined;
  let offset = record && found ? found.size : 0;
  // Retain the resumable prefix until the server has answered and disk capacity
  // for the effective representation has been checked.
  const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
  if (offset && record) {
    headers.Range = `bytes=${offset}-`;
    headers['If-Range'] = record.validator;
  }
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(45 * 60_000)]);
  progress(offset, route);
  const response = await fetchApprovedAsset(url, hosts, { headers, signal }, transfer.fetch);
  const encoding = response.headers.get('content-encoding');
  const size = response.headers.get('content-length');
  const validator = response.headers.get('etag');
  if (!response.body || ![200, 206].includes(response.status)) {
    await response.body?.cancel();
    if (response.status === 416) await rm(recordPath, { force: true });
    throw new AssetError(`The distributor returned HTTP ${response.status}.`, response.status);
  }
  if (response.status === 200) offset = 0;
  const range = `bytes ${offset}-${expectedBytes - 1}/${expectedBytes}`;
  if ((response.status === 206 && (!offset || !record || validator !== record.validator ||
      response.headers.get('content-range') !== range)) || (size !== null && size !== String(expectedBytes - offset)) ||
      (encoding && encoding !== 'identity')) {
    await response.body.cancel();
    await rm(recordPath, { force: true });
    throw new AssetError('The distributor returned an unexpected download representation. Retry from the beginning.');
  }
  const { bavail, bsize } = await statfs(dirname(partial), { bigint: true });
  const reclaimable = offset ? 0 : found?.size ?? 0;
  if (bavail * bsize + BigInt(reclaimable) < BigInt(expectedBytes - offset)) {
    await response.body.cancel();
    throw new AssetError('Insufficient disk space for the download.');
  }
  let received = offset;
  const startedAt = performance.now();
  let notifiedAt = 0;
  const handle = offset ? await openChecked(partial, 'r+') : await openFreshPartial(partial, recordPath);
  const reader = response.body.getReader();
  const cancelRead = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancelRead, { once: true });
  try {
    if (strongEtag(validator)) await writeResume(recordPath, { artifactId, validator });
    else await rm(recordPath, { force: true });
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const next = received + value.length;
      if (next > expectedBytes) throw new AssetError('The download exceeds its verified size.');
      const wait = limitKiB > 0
        ? (next - offset) / (limitKiB * 1024) * 1_000 - (performance.now() - startedAt) - 250 : 0;
      if (wait > 0) await delay(Math.ceil(wait), undefined, { signal });
      for (let written = 0; written < value.length;) {
        const { bytesWritten } = await handle.write(value, written, value.length - written, received + written);
        if (bytesWritten === 0) throw new AssetError('The download could not be written to disk.');
        written += bytesWritten;
      }
      received = next;
      if (Date.now() - notifiedAt >= 250 || received === expectedBytes) {
        notifiedAt = Date.now();
        progress(received, route);
      }
    }
    await handle.sync();
    if (received !== expectedBytes) throw new AssetError('The download was interrupted. Retry to continue.');
  } finally {
    signal.removeEventListener('abort', cancelRead);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    await handle.close();
  }
}

async function openFreshPartial(path: string, recordPath: string) {
  await rm(recordPath, { force: true });
  await rm(path, { force: true });
  return open(path, 'wx', 0o600);
}
