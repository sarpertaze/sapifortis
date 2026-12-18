import { createHash, randomUUID } from 'node:crypto';
import { access, link, lstat, mkdir, open, readFile, realpath, readdir, rename, statfs, unlink, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { freemem } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createPublicClient, header, managedUrl, readBounded, type TransferClient, type TransportResponse } from './transport.js';

const MiB = 1024 * 1024;
const SLICE = 2 * MiB;
const MINIMUM = 8 * MiB;
const MAX_ACTIVE = 4;
const MAX_PER_ORIGIN = 2;
const MAX_FILE = 16 * 1024 * MiB;
const VALID_ID = /^[a-f0-9-]{36}$/u;
const HEX = /^[a-f0-9]{64}$/u;
const ETag = /^"[\x21\x23-\x7e\x80-\xff]{1,240}"$/u;
const terminal = new Set(['completed', 'cancelled', 'failed']);

export type DownloadState = 'queued' | 'probing' | 'downloading' | 'paused' | 'interrupted' | 'completed' | 'cancelled' | 'failed';
export type DownloadSummary = {
  id: string;
  name: string;
  url?: string;
  totalBytes: number;
  receivedBytes: number;
  committedBytes: number;
  speedBps: number;
  etaSeconds?: number;
  state: DownloadState;
  route: 'SADE' | 'SADE HTTP/1.1' | 'SADE HTTP/2' | 'Chromium' | 'Legacy Chromium' | 'Legacy restart recovery';
  reason?: string;
  sessionOnly?: boolean;
  parallel?: number;
  sha256?: string;
};
type Range = { start: number; end: number };
type CheckpointRange = Range & { sha256: string };
type Representation = { bytes: number; validator: string; protocol: 'h2' | 'http/1.1'; sliceBytes: number };
type Saved = {
  schema: 1;
  id: string;
  profileId: string;
  url: string;
  destination: string;
  representation: Representation;
  committed: CheckpointRange[];
  autoResume: boolean;
  paused: boolean;
  recovery: boolean;
  speedKiB: number;
};
type Job = {
  summary: DownloadSummary;
  profileId: string;
  url: URL;
  destination: string;
  recovery: boolean;
  speedKiB: number;
  autoResume: boolean;
  paused: boolean;
  controller?: AbortController;
  verifying?: boolean;
  representation?: Representation;
  committed: CheckpointRange[];
  running: Map<number, { range: Range; received: number }>;
  targetTime: number;
  recordedAt: number;
  recordedBytes: number;
  checkpointWrite: Promise<void>;
  fallback?: (reason: string) => void;
};
export type SadeDependencies = {
  journal: string;
  encrypt?: (text: string) => Buffer | undefined | Promise<Buffer | undefined>;
  decrypt?: (buffer: Buffer) => string | Promise<string>;
  connect?: (url: URL, signal: AbortSignal) => Promise<TransferClient>;
  notify: (profileId: string, summary: DownloadSummary) => void;
  lowMemory?: () => boolean;
  markOrigin?: (file: string, source: URL) => Promise<void>;
};

function destinationKey(destination: string) {
  return process.platform === 'win32' ? destination.toLowerCase() : destination;
}

export function acceptableFilename(name: string): boolean {
  return Boolean(name) && name.length <= 220 && !/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(name) &&
    !/[ .]$/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name);
}

export function suggestedFilename(url: URL): string {
  try {
    const value = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    if (acceptableFilename(value)) return value;
  } catch { /* Invalid percent encoding is not a filename. */ }
  return 'download';
}

async function absent(file: string) {
  try {
    await lstat(file);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

async function validateDestination(file: string) {
  const name = path.basename(file);
  if (!path.isAbsolute(file) || !acceptableFilename(name) || file.length > 1024 ||
      (process.platform === 'win32' && !/^[A-Za-z]:\\/u.test(file))) {
    throw new Error('Choose a valid local destination for this download.');
  }
  const parent = await realpath(path.dirname(file));
  const destination = path.join(parent, name);
  if (!(await absent(destination))) throw new Error('Choose a new name. This download will not overwrite a file.');
  return destination;
}

function returnedRange(response: TransportResponse, range: Range, validator: string, total?: number) {
  const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(header(response.headers, 'content-range') ?? '');
  const encoding = header(response.headers, 'content-encoding');
  const bytes = Number(contentRange?.[3]);
  if (response.status !== 206 || !contentRange || Number(contentRange[1]) !== range.start ||
      Number(contentRange[2]) !== range.end || !Number.isSafeInteger(bytes) || bytes <= range.end ||
      (total !== undefined && bytes !== total) ||
      header(response.headers, 'content-length') !== String(range.end - range.start + 1) ||
      (encoding !== undefined && encoding !== 'identity') ||
      header(response.headers, 'etag') !== validator) {
    response.body.destroy();
    throw new Error('The server did not return the requested bytes with the same strong validator.');
  }
  return bytes;
}

async function verifyRepresentation(client: TransferClient, job: Job, signal: AbortSignal): Promise<Representation> {
  const head = await client.request(job.url, 'HEAD', {}, signal);
  head.body.destroy();
  const validator = header(head.headers, 'etag') ?? '';
  const length = header(head.headers, 'content-length') ?? '';
  const encoding = header(head.headers, 'content-encoding');
  const type = (header(head.headers, 'content-type') ?? '').split(';')[0];
  const advertised = Number(length);
  const maximum = job.recovery ? 256 * MiB : MAX_FILE;
  if (head.status !== 200 || !ETag.test(validator) || !/^\d+$/u.test(length) || !Number.isSafeInteger(advertised) ||
      advertised < (job.recovery ? 2 : MINIMUM) || advertised > maximum ||
      (encoding !== undefined && encoding !== 'identity') || /^(?:text\/html|application\/xhtml\+xml)$/iu.test(type ?? '')) {
    throw new Error('This server did not present an eligible direct file with a strong validator and known length.');
  }
  const sample = await client.request(job.url, 'GET', { range: 'bytes=0-0', 'if-range': validator }, signal);
  const bytes = returnedRange(sample, { start: 0, end: 0 }, validator, advertised);
  if ((await readBounded(sample.body, 1)).length !== 1) throw new Error('The range probe returned the wrong byte count.');
  return { bytes, validator, protocol: sample.protocol, sliceBytes: Math.max(SLICE, Math.ceil(bytes / 128 / MiB) * MiB) };
}

function plannedRanges(representation: Representation): Range[] {
  const ranges: Range[] = [];
  for (let start = 0; start < representation.bytes; start += representation.sliceBytes) {
    ranges.push({ start, end: Math.min(start + representation.sliceBytes, representation.bytes) - 1 });
  }
  return ranges;
}

async function hashRange(file: FileHandle, range: Range): Promise<string> {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(128 * 1024);
  for (let offset = range.start; offset <= range.end;) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, range.end - offset + 1), offset);
    if (!bytesRead) throw new Error('The partial file did not contain its expected bytes.');
    hash.update(buffer.subarray(0, bytesRead));
    offset += bytesRead;
  }
  return hash.digest('hex');
}

export class Sade {
  private readonly jobs = new Map<string, Job>();
  private readonly activeOrigins = new Map<string, number>();
  private active = 0;
  private closed = false;
  readonly ready: Promise<void>;

  constructor(private readonly dependencies: SadeDependencies) {
    this.ready = this.restore().catch(() => undefined);
  }

  list(profileId: string) {
    return [...this.jobs.values()].filter((job) => job.profileId === profileId).map((job) => ({ ...job.summary }));
  }

  async add(input: {
    profileId: string;
    url: string;
    destination: string;
    recovery?: boolean;
    speedKiB?: number;
    autoResume?: boolean;
    fallback?: (reason: string) => void;
  }): Promise<DownloadSummary> {
    await this.ready;
    if (this.closed) throw new Error('Downloads are shutting down.');
    const url = managedUrl(input.url);
    const destination = await validateDestination(input.destination);
    if ([...this.jobs.values()].some((job) => !terminal.has(job.summary.state) &&
      destinationKey(job.destination) === destinationKey(destination))) {
      throw new Error('Another download owns that destination.');
    }
    if ([...this.jobs.values()].filter((job) => !terminal.has(job.summary.state)).length >= 48) {
      throw new Error('The managed download queue is full.');
    }
    if (this.jobs.size >= 512) {
      for (const [old, previous] of this.jobs) {
        if (terminal.has(previous.summary.state)) {
          this.jobs.delete(old);
          break;
        }
      }
    }
    const id = randomUUID();
    const job: Job = {
      summary: { id, url: url.href, name: path.basename(destination), totalBytes: 0, receivedBytes: 0,
        committedBytes: 0, speedBps: 0, state: 'queued', route: input.recovery ? 'Legacy restart recovery' : 'SADE',
        reason: 'Waiting for a transfer slot and origin verification.' },
      profileId: input.profileId, url, destination, recovery: input.recovery === true,
      autoResume: input.autoResume === true && Boolean(this.dependencies.encrypt && this.dependencies.decrypt),
      speedKiB: input.speedKiB ?? 0, paused: false,
      committed: [], running: new Map(), targetTime: 0, recordedAt: performance.now(), recordedBytes: 0,
      checkpointWrite: Promise.resolve(), fallback: input.fallback,
    };
    this.jobs.set(id, job);
    this.emit(job);
    queueMicrotask(() => this.dispatch());
    return { ...job.summary };
  }

  restartOptions(profileId: string, id: string) {
    const job = this.get(profileId, id);
    if (!job || !terminal.has(job.summary.state)) return;
    return { url: job.url.href, route: job.recovery ? 'recovery' : 'sade',
      speedKiB: job.speedKiB, autoResume: job.autoResume };
  }

  forget(profileId: string, id: string) {
    if (this.restartOptions(profileId, id)) this.jobs.delete(id);
  }

  file(profileId: string, id: string) {
    const job = this.get(profileId, id);
    return job?.summary.state === 'completed' ? job.destination : undefined;
  }

  async control(profileId: string, id: string, action: 'pause' | 'resume' | 'cancel') {
    const job = this.get(profileId, id);
    if (!job || terminal.has(job.summary.state) || job.verifying) return job ? { ...job.summary } : null;
    if (action === 'resume') {
      if (!['paused', 'interrupted'].includes(job.summary.state)) return { ...job.summary };
      job.paused = false;
      job.summary.state = 'queued';
      job.summary.reason = undefined;
      await this.checkpoint(job);
      this.dispatch();
    } else {
      job.paused = action === 'pause';
      job.summary.state = job.paused ? 'paused' : 'cancelled';
      job.summary.reason = undefined;
      job.controller?.abort();
      if (job.paused) await this.checkpoint(job);
      else if (!job.controller) await this.removePartial(job);
    }
    this.emit(job);
    return { ...job.summary };
  }

  dispose() {
    this.closed = true;
    for (const job of this.jobs.values()) {
      if (!job.controller) continue;
      job.summary.state = job.paused ? 'paused' : 'interrupted';
      job.controller.abort();
    }
  }

  private get(profile: string, id: string) {
    const job = this.jobs.get(id);
    return job?.profileId === profile ? job : undefined;
  }

  private partial(job: Job) {
    return path.join(path.dirname(job.destination), `.sapifortis-${job.summary.id}.partial`);
  }

  private journalFile(id: string) { return path.join(this.dependencies.journal, `${id}.sade`); }

  private emit(job: Job) { this.dependencies.notify(job.profileId, { ...job.summary }); }

  private dispatch() {
    if (this.closed) return;
    for (const job of this.jobs.values()) {
      if (this.active >= MAX_ACTIVE) break;
      if (job.controller || job.summary.state !== 'queued') continue;
      const origin = job.url.origin;
      const current = this.activeOrigins.get(origin) ?? 0;
      if (current >= MAX_PER_ORIGIN) continue;
      this.active++;
      this.activeOrigins.set(origin, current + 1);
      const controller = new AbortController();
      job.controller = controller;
      void this.run(job, controller.signal).finally(() => {
        job.controller = undefined;
        this.active--;
        const remaining = (this.activeOrigins.get(origin) ?? 1) - 1;
        if (remaining) this.activeOrigins.set(origin, remaining);
        else this.activeOrigins.delete(origin);
        this.emit(job);
        this.dispatch();
      }).catch(() => undefined);
    }
  }

  private async run(job: Job, signal: AbortSignal) {
    const temporary = this.partial(job);
    let file: FileHandle | undefined;
    let client: TransferClient | undefined;
    try {
      job.summary.state = 'probing';
      this.emit(job);
      const destination = await validateDestination(job.destination);
      if (destinationKey(destination) !== destinationKey(job.destination)) {
        throw new Error('The destination directory changed.');
      }
      client = await (this.dependencies.connect ?? createPublicClient)(job.url, signal);
      const result = await verifyRepresentation(client, job, signal);
      if (job.representation && (result.bytes !== job.representation.bytes || result.validator !== job.representation.validator)) {
        throw new Error('The file changed on the server. Start a new download.');
      }
      signal.throwIfAborted();
      const space = await statfs(path.dirname(job.destination), { bigint: true });
      if (space.bavail * space.bsize < BigInt(result.bytes - job.summary.committedBytes + 16 * MiB)) {
        throw new Error('The download destination does not have enough free space.');
      }
      if (job.representation && !(await absent(temporary))) {
        const before = await lstat(temporary);
        if (!before.isFile() || before.nlink !== 1) throw new Error('The saved partial file is invalid.');
        file = await open(temporary, 'r+');
        const opened = await file.stat();
        if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== result.bytes ||
            opened.nlink !== 1) throw new Error('The saved partial file changed.');
        for (const range of job.committed) {
          signal.throwIfAborted();
          if (range.sha256 !== await hashRange(file, range)) throw new Error('The saved partial bytes changed.');
        }
      } else {
        if (job.committed.length) throw new Error('The saved partial file is missing.');
        file = await open(temporary, 'wx+', 0o600);
        await file.truncate(result.bytes);
        await file.sync();
      }
      job.representation = result;
      job.summary.totalBytes = result.bytes;
      job.summary.route = job.recovery ? 'Legacy restart recovery' : result.protocol === 'h2' ? 'SADE HTTP/2' : 'SADE HTTP/1.1';
      job.summary.state = 'downloading';
      job.summary.reason = undefined;
      job.recordedAt = performance.now();
      job.recordedBytes = job.summary.committedBytes;
      job.targetTime = job.recordedAt;
      await this.checkpoint(job);
      this.emit(job);
      await this.transfer(job, client, file, signal);
      signal.throwIfAborted();
      if (job.summary.committedBytes !== result.bytes) throw new Error('Download coverage is incomplete.');
      job.verifying = true;
      const sha256 = await hashRange(file, { start: 0, end: result.bytes - 1 });
      const opened = await file.stat();
      await file.close();
      file = undefined;
      const checked = await lstat(temporary);
      if (checked.ino !== opened.ino || checked.dev !== opened.dev || checked.nlink !== 1 ||
          !checked.isFile() || checked.size !== result.bytes || await realpath(path.dirname(temporary)) !== path.dirname(temporary)) {
        throw new Error('The partial file or its directory changed before completion.');
      }
      signal.throwIfAborted();
      await this.dependencies.markOrigin?.(temporary, job.url);
      await link(temporary, job.destination);
      job.summary.sha256 = sha256;
      job.summary.state = 'completed';
      await this.removePartial(job);
    } catch (error) {
      if (!signal.aborted && !job.representation && job.fallback) {
        job.summary.state = 'failed';
        job.summary.reason = 'Managed eligibility failed. Chromium will ask where to save the file.';
        job.fallback(job.summary.reason);
        this.jobs.delete(job.summary.id);
      } else if (!signal.aborted) {
        job.summary.state = job.representation ? 'interrupted' : 'failed';
        job.summary.reason = error instanceof Error ? error.message.replace(/\b(?:https?:\/\/)[^\s]+/giu, '[origin]') : 'Download failed.';
      }
    } finally {
      job.verifying = false;
      job.summary.speedBps = 0;
      job.summary.parallel = 0;
      job.summary.etaSeconds = undefined;
      job.summary.receivedBytes = job.summary.committedBytes;
      await file?.close().catch(() => undefined);
      client?.close();
      if (job.summary.state === 'cancelled') await this.removePartial(job);
      if (job.summary.state === 'paused' || job.summary.state === 'interrupted') {
        await this.checkpoint(job).catch(() => { job.summary.reason = 'The disk checkpoint could not be saved.'; });
      }
    }
  }

  private async transfer(job: Job, client: TransferClient, file: FileHandle, signal: AbortSignal) {
    const result = job.representation!;
    const done = new Set(job.committed.map((part) => part.start));
    const remaining = plannedRanges(result).filter((part) => !done.has(part.start));
    const abort = new AbortController();
    const workSignal = AbortSignal.any([signal, abort.signal]);
    const workers = new Set<Promise<void>>();
    let ceiling = 2;
    let previousRate = 0;
    let lastSplit = performance.now();
    const update = () => {
      const now = performance.now();
      const count = job.summary.committedBytes + [...job.running.values()].reduce((sum, part) => sum + part.received, 0);
      job.summary.receivedBytes = count;
      job.summary.parallel = job.running.size;
      const elapsed = now - job.recordedAt;
      if (elapsed >= 900) {
        job.summary.speedBps = Math.max(0, Math.round((count - job.recordedBytes) * 1000 / elapsed));
        job.summary.etaSeconds = job.summary.speedBps
          ? Math.ceil((result.bytes - count) / job.summary.speedBps) : undefined;
        if (now - lastSplit >= 2000 && job.running.size >= ceiling && remaining.length > 0 && ceiling < 4 &&
            job.summary.speedBps > 0 && job.summary.speedBps >= previousRate * 0.8 && !job.speedKiB) {
          ceiling++;
          lastSplit = now;
        }
        previousRate = job.summary.speedBps;
        job.recordedBytes = count;
        job.recordedAt = now;
        this.emit(job);
      }
    };
    const tick = setInterval(update, 1000);
    tick.unref();
    try {
      while (remaining.length || workers.size) {
        workSignal.throwIfAborted();
        const lowMemory = (this.dependencies.lowMemory ?? (() => freemem() < 512 * MiB))();
        const wanted = job.recovery || job.speedKiB || lowMemory ? 1 : ceiling;
        while (remaining.length && workers.size < wanted) {
          const range = remaining.shift()!;
          const running = { range, received: 0 };
          job.running.set(range.start, running);
          const task = this.receive(job, client, file, running, workSignal).then(async (sha256) => {
            await file.sync();
            workSignal.throwIfAborted();
            job.committed.push({ ...range, sha256 });
            job.summary.committedBytes += running.received;
            job.running.delete(range.start);
            await this.checkpoint(job);
          }).catch((error: unknown) => {
            abort.abort(error);
            throw error;
          }).finally(() => {
            job.running.delete(range.start);
            workers.delete(task);
            update();
          });
          workers.add(task);
        }
        update();
        await Promise.race(workers);
      }
    } finally {
      clearInterval(tick);
      abort.abort();
      await Promise.allSettled(workers);
    }
  }

  private async receive(job: Job, client: TransferClient, file: FileHandle,
    worker: { range: Range; received: number }, signal: AbortSignal) {
    const { start, end } = worker.range;
    const { bytes, validator, protocol } = job.representation!;
    const response = await client.request(job.url, 'GET', { range: `bytes=${start}-${end}`, 'if-range': validator }, signal);
    if (response.protocol !== protocol) {
      response.body.destroy();
      throw new Error('The download protocol changed between validated ranges.');
    }
    returnedRange(response, worker.range, validator, bytes);
    const hash = createHash('sha256');
    for await (const chunk of response.body) {
      signal.throwIfAborted();
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (start + worker.received + buffer.length > end + 1) throw new Error('A range returned excess bytes.');
      if (job.speedKiB) {
        const now = performance.now();
        job.targetTime = Math.max(now, job.targetTime) + buffer.length * 1000 / (1024 * job.speedKiB);
        await delay(Math.max(0, job.targetTime - now), undefined, { signal });
      }
      let written = 0;
      while (written < buffer.length) {
        const result = await file.write(buffer, written, buffer.length - written, start + worker.received + written);
        if (!result.bytesWritten) throw new Error('Could not write the partial download.');
        written += result.bytesWritten;
      }
      hash.update(buffer);
      worker.received += buffer.length;
    }
    if (worker.received !== end - start + 1) throw new Error('A range ended before its complete byte count.');
    return hash.digest('hex');
  }

  private async checkpoint(job: Job) {
    const { encrypt } = this.dependencies;
    if (!job.representation || !encrypt) return;
    const snapshot: Saved = {
      schema: 1, id: job.summary.id, profileId: job.profileId, url: job.url.href, destination: job.destination,
      representation: job.representation, committed: [...job.committed], autoResume: job.autoResume,
      paused: job.paused, recovery: job.recovery, speedKiB: job.speedKiB,
    };
    const journal = this.journalFile(job.summary.id);
    job.checkpointWrite = job.checkpointWrite.catch(() => undefined).then(async () => {
      const bytes = await encrypt(JSON.stringify(snapshot));
      if (!bytes) return;
      const tmp = `${journal}.${randomUUID()}.tmp`;
      try {
        await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
        await rename(tmp, journal);
      } finally {
        await unlink(tmp).catch(() => undefined);
      }
    });
    return job.checkpointWrite;
  }

  private async removePartial(job: Job) {
    await job.checkpointWrite.catch(() => undefined);
    await Promise.allSettled([unlink(this.partial(job)), unlink(this.journalFile(job.summary.id))]);
  }

  private async restore() {
    await mkdir(this.dependencies.journal, { recursive: true });
    if (!this.dependencies.decrypt) return;
    for (const name of (await readdir(this.dependencies.journal)).filter((entry) => entry.endsWith('.sade')).slice(0, 128)) {
      const id = path.basename(name, '.sade');
      if (!VALID_ID.test(id)) continue;
      try {
        const item = this.journalFile(id);
        const file = await lstat(item);
        if (!file.isFile() || file.size > 128 * 1024) continue;
        const record = JSON.parse(await this.dependencies.decrypt(await readFile(item))) as Saved;
        const result = record.representation;
        if (record.schema !== 1 || record.id !== id || typeof record.profileId !== 'string' || record.profileId.length > 128 ||
            !result || !ETag.test(result.validator) || !Number.isSafeInteger(result.bytes) || result.bytes < 2 ||
            result.bytes > (record.recovery ? 256 * MiB : MAX_FILE) || !['http/1.1','h2'].includes(result.protocol) ||
            result.sliceBytes !== Math.max(SLICE, Math.ceil(result.bytes / 128 / MiB) * MiB) ||
            !Array.isArray(record.committed) || record.committed.length > 128 ||
            !Number.isSafeInteger(record.speedKiB) || record.speedKiB < 0 || record.speedKiB > 102400) continue;
        const planned = new Map(plannedRanges(result).map((part) => [part.start, part.end]));
        const seen = new Set<number>();
        for (const range of record.committed) {
          if (range.end !== planned.get(range.start) || !HEX.test(range.sha256) || seen.has(range.start)) {
            throw new Error('Invalid checkpoint coverage.');
          }
          seen.add(range.start);
        }
        const url = managedUrl(record.url);
        const destination = await validateDestination(record.destination);
        if ([...this.jobs.values()].some((job) => destinationKey(job.destination) === destinationKey(destination))) continue;
        const committedBytes = record.committed.reduce((sum, range) => sum + range.end - range.start + 1, 0);
        const autoResume = record.autoResume === true;
        const paused = record.paused === true;
        const job: Job = {
          summary: { id, name: path.basename(destination), url: url.href, totalBytes: result.bytes,
            committedBytes, receivedBytes: committedBytes, speedBps: 0,
            state: paused ? 'paused' : autoResume ? 'queued' : 'interrupted',
            route: record.recovery ? 'Legacy restart recovery' : result.protocol === 'h2' ? 'SADE HTTP/2' : 'SADE HTTP/1.1',
            reason: paused ? 'Paused before restart.' : autoResume ? undefined : 'Resume the saved download when ready.' },
          profileId: record.profileId, url, destination, recovery: record.recovery === true, paused, autoResume,
          speedKiB: record.speedKiB, representation: result, committed: record.committed, running: new Map(),
          recordedAt: 0, recordedBytes: committedBytes, targetTime: 0, checkpointWrite: Promise.resolve(),
        };
        await access(this.partial(job));
        this.jobs.set(id, job);
      } catch { /* Invalid records are left quarantined without accessing their destination. */ }
    }
    this.dispatch();
  }
}
