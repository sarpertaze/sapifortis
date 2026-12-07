import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, rename, rmdir, statfs, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isDownloadLimit } from '../shared/contracts';
import { type AssetFetch, hashRegularFile, readBoundedFile } from './asset-transfer';
import { checkDirectories, inspectTransferDestination } from './bookmark-file';
import type { WindowsResources } from './windows-resources';

const maximumLength = 256 * 1024 * 1024;
const checkpointSize = 512 * 1024;
const maxJobs = 8;
const maxAge = 7 * 24 * 60 * 60 * 1_000;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const digestPattern = /^[a-f0-9]{64}$/u;
const etagPattern = /^"[\x21\x23-\x7e]{1,254}"$/u;
const emptyPrefix = createHash('sha256').digest('hex');

export function recoveryUrl(raw: string): URL | undefined {
  const url = URL.parse(raw);
  if (url?.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash ||
      url.href.length > 1_024 || !/^\/[a-zA-Z0-9._~/-]+$/u.test(url.pathname)) return undefined;
  return url;
}

export class RecoveryRejected extends Error {}

export interface RecoveryTarget {
  id: string;
  profile: string;
  path: string;
}

interface RecoveryRecord extends RecoveryTarget {
  schema: 1;
  automatic: boolean;
  targetIdentity: string;
  sealedUrl: string;
  confirmedAt: number;
  validator: string;
  total: number;
  received: number;
  sha256: string;
  rateKiB: number;
}

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function publicBytes(response: Response): boolean {
  const headers = response.headers;
  const cache = headers.get('cache-control')?.split(',').map(value => value.trim().toLowerCase().split('=')[0]) ?? [];
  const vary = headers.get('vary')?.split(',').map(value => value.trim().toLowerCase()) ?? [];
  const encoding = headers.get('content-encoding');
  return cache.includes('public') && !cache.some(value => ['private', 'no-store', 'no-cache'].includes(value)) &&
    vary.every(name => name === 'accept-encoding') && (!encoding || encoding.toLowerCase() === 'identity');
}

function signedSize(header: string | null): number {
  return header && /^[1-9]\d{0,9}$/u.test(header) ? Number(header) : 0;
}

export class DownloadRecovery {
  constructor(private readonly directory: string, private readonly resources: WindowsResources, private readonly fetch: AssetFetch) {}

  get available(): boolean { return Boolean(this.resources.quarantineDownload && this.resources.protectDownloadSource); }

  private async recoverySource(encoded: string): Promise<URL | undefined> {
    if (encoded.length > 4_096 || !/^[a-zA-Z0-9+/=]+$/u.test(encoded)) return undefined;
    try {
      const decoded = await this.resources.protectDownloadSource?.(Buffer.from(encoded, 'base64'), true);
      return decoded ? recoveryUrl(new TextDecoder('utf-8', { fatal: true }).decode(decoded)) : undefined;
    }
    catch { return undefined; }
  }

  private async guardDirectory(directory: string, create = false): Promise<void> {
    if (create) await mkdir(directory, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    await checkDirectories(directory, this.resources);
  }

  private async ownedJob(target: RecoveryTarget, create = false): Promise<string> {
    if (!idPattern.test(target.id) || !target.profile || target.profile.length > 128) throw new RecoveryRejected('Unknown recovery job.');
    await this.guardDirectory(this.directory, create);
    const directory = join(this.directory, target.id);
    if (create) await mkdir(directory, { mode: 0o700 });
    await this.guardDirectory(directory);
    return directory;
  }

  private async guardTarget(filename: string, identity?: string) {
    const target = await inspectTransferDestination(filename, this.resources, [extname(filename).toLowerCase()]);
    const profile = (await checkDirectories(dirname(this.directory), this.resources)).at(-1);
    if (target.directoryIdentity.split('/').some(parent => parent === profile?.identity) ||
        basename(filename).startsWith('.sapifortis-recovery-')) throw new RecoveryRejected('Choose a destination outside browser storage.');
    if (target.stamp !== null || (identity && identity !== target.directoryIdentity)) {
      throw new RecoveryRejected('The destination already exists or its folder changed.');
    }
    return target;
  }

  private async journal(directory: string, record: RecoveryRecord): Promise<void> {
    const temporary = join(directory, `${randomUUID()}.checkpoint`);
    try {
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
      await rename(temporary, join(directory, 'record.json'));
    } finally { await unlink(temporary).catch(() => undefined); }
  }

  async inspect(target: RecoveryTarget): Promise<RecoveryRecord | undefined> {
    try {
      const directory = await this.ownedJob(target);
      const data: Partial<RecoveryRecord> = JSON.parse((await readBoundedFile(join(directory, 'record.json'), 8_192)).toString('utf8'));
      if (data.schema !== 1 || data.profile !== target.profile || data.id !== target.id || data.path !== target.path ||
          typeof data.targetIdentity !== 'string' || typeof data.sealedUrl !== 'string' || !await this.recoverySource(data.sealedUrl) ||
          typeof data.confirmedAt !== 'number' || data.confirmedAt > Date.now() || Date.now() - data.confirmedAt > maxAge ||
          typeof data.validator !== 'string' || !etagPattern.test(data.validator) || typeof data.sha256 !== 'string' ||
          !digestPattern.test(data.sha256) || !isDownloadLimit(data.rateKiB) || typeof data.total !== 'number' ||
          !Number.isSafeInteger(data.total) || data.total < 1 || data.total > maximumLength ||
          typeof data.received !== 'number' || !Number.isSafeInteger(data.received) || data.received < 0 || data.received > data.total) return;
      const automatic = data.automatic === true && await lstat(join(directory, 'automatic.disabled'))
        .then(() => false, error => missing(error));
      return { ...data, automatic } as RecoveryRecord;
    } catch { return undefined; }
  }

  async discard(target: RecoveryTarget): Promise<void> {
    try {
      const directory = await this.ownedJob(target);
      await unlink(join(directory, 'record.json')).catch(error => { if (!missing(error)) throw error; });
      for (const entry of await readdir(directory)) {
        if (/^(?:automatic\.disabled|prefix\.part|[a-f0-9-]{36}\.checkpoint)$/u.test(entry)) await unlink(join(directory, entry));
      }
      await rmdir(directory);
    } catch { /* Never recurse into or delete anything outside this job. */ }
  }

  async disableAutomatic(target: RecoveryTarget): Promise<void> {
    try {
      const directory = await this.ownedJob(target);
      await writeFile(join(directory, 'automatic.disabled'), '', { flag: 'wx', mode: 0o600, flush: true });
    } catch (error) {
      if (!missing(error) && !(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    }
  }

  async start(target: RecoveryTarget, url: URL, rateKiB: number, signal: AbortSignal, progress: (received: number, total: number) => void,
    automatic = false) {
    const source = await this.resources.protectDownloadSource?.(Buffer.from(url.href), false);
    if (!source) throw new RecoveryRejected('Windows recovery storage is unavailable.');
    const location = await this.guardTarget(target.path);
    await this.guardDirectory(this.directory, true);
    if ((await readdir(this.directory)).length >= maxJobs) throw new RecoveryRejected('There are too many saved recovery jobs.');
    const directory = await this.ownedJob(target, true);
    const partial = await open(join(directory, 'prefix.part'), 'wx+', 0o600);
    try {
      const response = await this.request(url, signal);
      const validator = response.headers.get('etag') ?? '';
      const total = signedSize(response.headers.get('content-length'));
      if (response.status !== 200 || !publicBytes(response) || !etagPattern.test(validator) || !total || total > maximumLength ||
          response.headers.get('accept-ranges')?.toLowerCase() !== 'bytes' || !response.body) {
        await response.body?.cancel();
        throw new RecoveryRejected('This site did not offer a verifiable public download.');
      }
      const record: RecoveryRecord = { ...target, schema: 1, automatic, targetIdentity: location.directoryIdentity,
        sealedUrl: source.toString('base64'),
        confirmedAt: Date.now(), validator, total, received: 0, sha256: emptyPrefix, rateKiB };
      await this.journal(directory, record);
      await this.receive(directory, partial, record, response.body, createHash('sha256'), signal, progress);
    } finally { await partial.close(); }
    const record = await this.inspect(target);
    if (!record || record.total !== record.received) throw new RecoveryRejected('Recovery verification did not finish.');
    await this.promote(directory, record, signal);
  }

  async resume(target: RecoveryTarget, signal: AbortSignal, progress: (received: number, total: number) => void,
    mayConnect: () => boolean = () => true) {
    const record = await this.inspect(target);
    if (!record || record.received === 0) throw new RecoveryRejected('A verified partial file is unavailable.');
    await this.guardTarget(target.path, record.targetIdentity);
    const directory = await this.ownedJob(target);
    const file = join(directory, 'prefix.part');
    const before = await lstat(file);
    if (!before.isFile() || before.nlink !== 1 || !this.resources.ordinaryPathEntry?.(file)) {
      throw new RecoveryRejected('The partial file changed.');
    }
    const partial = await open(file, 'r+');
    try {
      const metadata = await partial.stat();
      if (metadata.dev !== before.dev || metadata.ino !== before.ino || metadata.size < record.received || metadata.size > record.total) {
        throw new RecoveryRejected('The partial file changed.');
      }
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(checkpointSize);
      for (let offset = 0; offset < record.received;) {
        signal.throwIfAborted();
        const { bytesRead } = await partial.read(buffer, 0, Math.min(buffer.length, record.received - offset), offset);
        if (bytesRead === 0) throw new RecoveryRejected('The partial file is incomplete.');
        hash.update(buffer.subarray(0, bytesRead));
        offset += bytesRead;
      }
      if (hash.copy().digest('hex') !== record.sha256) throw new RecoveryRejected('The partial file failed verification.');
      await partial.truncate(record.received);
      if (!mayConnect()) throw new Error('The recovery profile is no longer active.');
      if (record.received < record.total) {
        const source = await this.recoverySource(record.sealedUrl);
        if (!source) throw new RecoveryRejected('The saved download source is unavailable.');
        const response = await this.request(source, signal, {
          range: `bytes=${record.received}-`, 'if-range': record.validator,
        });
        const exact = `bytes ${record.received}-${record.total - 1}/${record.total}`;
        if (response.status !== 206 || !publicBytes(response) || response.headers.get('etag') !== record.validator ||
            response.headers.get('content-range') !== exact || signedSize(response.headers.get('content-length')) !== record.total - record.received ||
            !response.body) {
          await response.body?.cancel();
          throw new RecoveryRejected('The site changed the file or declined an exact byte-range request.');
        }
        await this.receive(directory, partial, record, response.body, hash, signal, progress);
      }
    } finally { await partial.close(); }
    if (!mayConnect()) throw new Error('The recovery profile is no longer active.');
    await this.promote(directory, record, signal);
  }

  private request(url: URL, signal: AbortSignal, headers: Record<string, string> = {}) {
    return this.fetch(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual',
      headers: { 'accept-encoding': 'identity', ...headers }, signal });
  }

  private async receive(directory: string, partial: Awaited<ReturnType<typeof open>>, record: RecoveryRecord,
    body: ReadableStream<Uint8Array>, hash: ReturnType<typeof createHash>, signal: AbortSignal,
    progress: (received: number, total: number) => void) {
    const reader = body.getReader();
    const start = performance.now();
    const offset = record.received;
    let received = offset;
    try {
      const space = await statfs(directory, { bigint: true });
      if (space.bavail * space.bsize < BigInt(record.total - offset)) throw new RecoveryRejected('There is not enough staging space.');
      progress(received, record.total);
      for (;;) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        const next = received + value.length;
        if (next > record.total) throw new RecoveryRejected('The server exceeded the expected length.');
        if (record.rateKiB) {
          const milliseconds = (next - offset) * 1000 / (record.rateKiB * 1024) - (performance.now() - start);
          if (milliseconds > 0) await wait(Math.ceil(milliseconds), undefined, { signal });
        }
        for (let position = 0; position < value.length;) {
          const { bytesWritten } = await partial.write(value, position, value.length - position, received + position);
          if (!bytesWritten) throw new Error('Staging write did not finish.');
          position += bytesWritten;
        }
        hash.update(value);
        received = next;
        if (received < record.total && received - record.received >= checkpointSize) {
          await partial.sync();
          const saved = { ...record, received, sha256: hash.copy().digest('hex') };
          await this.journal(directory, saved);
          Object.assign(record, saved);
          progress(received, record.total);
        }
      }
      if (received !== record.total) throw new Error('The transfer ended before completion.');
      await partial.sync();
      const saved = { ...record, received, sha256: hash.digest('hex') };
      await this.journal(directory, saved);
      Object.assign(record, saved);
      progress(received, record.total);
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }

  private async promote(directory: string, record: RecoveryRecord, signal: AbortSignal) {
    const target = await this.guardTarget(record.path, record.targetIdentity);
    const temporary = join(dirname(target.file), `.sapifortis-recovery-${randomUUID()}${extname(target.file)}`);
    let copied = false;
    try {
      signal.throwIfAborted();
      await copyFile(join(directory, 'prefix.part'), temporary, constants.COPYFILE_EXCL);
      copied = true;
      await this.resources.quarantineDownload!(temporary);
      const verified = await hashRegularFile(temporary, record.total, signal);
      if (verified.size !== record.total || verified.sha256 !== record.sha256 || !this.resources.ordinaryPathEntry?.(temporary)) {
        throw new RecoveryRejected('The saved copy failed verification.');
      }
      const data = await open(temporary, 'r+');
      try {
        const stat = await data.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size !== record.total) throw new RecoveryRejected('The saved copy was changed.');
        await data.sync();
      } finally { await data.close(); }
      await this.guardTarget(record.path, record.targetIdentity);
      signal.throwIfAborted();
      await link(temporary, target.file);
    } finally {
      if (copied) await unlink(temporary).catch(error => { if (!missing(error)) throw error; });
    }
    await this.discard(record);
  }
}
