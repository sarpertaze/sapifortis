import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, rename, rm, statfs } from 'node:fs/promises';
import { arch, availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { aiModelIds, type AiArtifactModelId, type AiModelState, type AiRuntimeModel } from '../../shared/ai.js';
import type { AssetTransferRoute, CommunityModelPreview, ModelFitEstimate, ModelHardware, ModelUpdateResult } from '../../shared/model-hub';
import {
  AssetError, assetResumeFile, hashRegularFile, huggingFaceAssetHosts, regularFile, transferAsset, type AssetFetch,
} from '../asset-transfer';
import { inspectCommunityRepository } from './catalog';
import { maxModelBytes, readGgufMetadata } from './gguf';
import { artifactUrl, legacyModelRegistry, modelRegistry, type LegacyModelId, type ModelArtifact } from './registry.js';

const dynamicModelId = /^(local|community)-([a-f0-9]{64})$/;
const digest = /^[a-f0-9]{64}$/;
const repositoryName = /^[a-z0-9][a-z0-9_.-]{0,95}\/[a-z0-9][a-z0-9_.-]{0,95}$/i;
const fileName = /^[a-z0-9][a-z0-9_. -]{0,170}\.gguf$/i;
const formats = new Set(['gemma3', 'apertus', 'qwen35', 'granite', 'chatml']);
const verifiedStates = new Set<AiModelState>(['installed', 'loading', 'active', 'update-available']);
const maxRegistryRecords = 128;

export interface ModelStoreOptions {
  fetch?: AssetFetch;
  rateLimitKiB?: () => number;
}

export type HubRuntimeModel = AiRuntimeModel & Omit<ModelArtifact, 'legacyPath' | 'chatFormat'> & {
  transferRoute?: AssetTransferRoute;
  updateAvailable?: CommunityModelPreview;
};

type ModelStatus = Pick<HubRuntimeModel, 'state' | 'receivedBytes' | 'error' | 'transferRoute'>;

async function verifyFile(artifact: ModelArtifact, path: string, signal?: AbortSignal): Promise<boolean> {
  if ((await regularFile(path))?.size !== artifact.sizeBytes) return false;
  const { size, sha256 } = await hashRegularFile(path, artifact.sizeBytes, signal);
  return size === artifact.sizeBytes && sha256 === artifact.sha256;
}

function modelFailure(error: unknown, operation: string): AssetError {
  if (error instanceof AssetError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOSPC') return new AssetError('Insufficient disk space for the model.');
  if (code === 'EPERM' || code === 'EACCES') return new AssetError('Model storage is inaccessible.');
  return new AssetError(operation);
}

function persistedArtifact(id: string, json: string): ModelArtifact | undefined {
  if (json.length > 4_096) return undefined;
  const match = id.match(dynamicModelId);
  if (!match) return undefined;
  const artifact = JSON.parse(json) as ModelArtifact | null;
  if (!artifact || !digest.test(artifact.sha256) || match[2] !== artifact.sha256 || match[1] !== artifact.origin ||
      (artifact.chatFormat !== undefined && !formats.has(artifact.chatFormat)) ||
      !Number.isSafeInteger(artifact.sizeBytes) || artifact.sizeBytes < 48 || artifact.sizeBytes > maxModelBytes ||
      !Number.isSafeInteger(artifact.defaultContext) || artifact.defaultContext < 512 || artifact.defaultContext > 8192 ||
      typeof artifact.title !== 'string' || artifact.title.length > 176 ||
      typeof artifact.file !== 'string' || artifact.file.length > 176 ||
      typeof artifact.license !== 'string' || artifact.license.length > 50 || artifact.legacyPath !== undefined ||
      (artifact.termsUrl !== undefined && (typeof artifact.termsUrl !== 'string' || !/^https:\/\//.test(artifact.termsUrl))) ||
      (artifact.upstream !== undefined && !repositoryName.test(artifact.upstream))) return undefined;
  if (artifact.origin === 'local') {
    if (artifact.integrity !== 'local-fingerprint' || artifact.artifactId !== `local:sha256:${artifact.sha256}` ||
        artifact.repository !== undefined || artifact.revision !== undefined || !artifact.chatFormat) return undefined;
  } else if (artifact.integrity !== 'publisher-sha256' || !artifact.repository || !repositoryName.test(artifact.repository) ||
      !artifact.revision || !/^[a-f0-9]{40}$/.test(artifact.revision) || !fileName.test(artifact.file) ||
      artifact.artifactId !== `hf:${artifact.repository}@${artifact.revision}/${artifact.file}#${artifact.sha256}`) return undefined;
  return artifact;
}

export async function probeModelHardware(directory: string): Promise<ModelHardware> {
  const disk = await statfs(directory, { bigint: true }).catch(() => statfs(dirname(directory), { bigint: true })).catch(() => undefined);
  const freeBytes = disk && disk.bavail * disk.bsize;
  return {
    totalMemoryBytes: totalmem(), freeMemoryBytes: freemem(),
    modelDiskFreeBytes: freeBytes === undefined || freeBytes > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(freeBytes),
    cpuModel: cpus()[0]?.model.trim() ?? '', logicalProcessors: availableParallelism(),
    architecture: arch(), cpuInstructions: 'unknown', gpuBackend: 'unverified', gpuVramBytes: null,
  };
}

export function estimateModelFit(artifact: ModelArtifact, hardware: ModelHardware, context = artifact.defaultContext): ModelFitEstimate {
  const expectedRam: Record<string, number> = {
    'Nano AI': 650e6, 'Light AI': 900e6, 'Medium AI': 1.6e9, 'Pro AI': 4.5e9, 'Ultra AI': 9.15e9,
  };
  const baseline = artifact.origin === 'official' ? expectedRam[artifact.title] : undefined;
  const contextBytes = Math.max(0, context - (baseline ? artifact.defaultContext : 0)) * 128 * 1024;
  const estimatedRamBytes = Math.round((baseline ?? (artifact.sizeBytes * 1.45 + 256 * 1024 ** 2)) + contextBytes);
  const availableForModelsBytes = Math.max(0, hardware.freeMemoryBytes - 768 * 1024 ** 2);
  const fit = hardware.architecture !== 'x64' ? 'unknown'
    : availableForModelsBytes < estimatedRamBytes ? 'insufficient-memory'
      : availableForModelsBytes < estimatedRamBytes * 1.25 ? 'limited'
        : availableForModelsBytes < estimatedRamBytes * 2 ? 'compatible' : 'recommended';
  return { fit, estimatedRamBytes, availableForModelsBytes, requiredFreeDiskBytes: artifact.sizeBytes };
}

export class LocalModelStore {
  readonly #artifacts = new Map<AiArtifactModelId, ModelArtifact>(aiModelIds.map(id => [id, modelRegistry[id]]));
  readonly #states = new Map<AiArtifactModelId, ModelStatus>();
  readonly #downloads = new Map<AiArtifactModelId, AbortController>();
  readonly #operations = new Set<AiArtifactModelId>();
  readonly #updates = new Map<AiArtifactModelId, CommunityModelPreview>();
  #scan: Promise<void> | undefined;
  #importing = false;

  constructor(readonly directory: string, readonly onChange: () => void, readonly options: ModelStoreOptions = {}) {}

  list(): HubRuntimeModel[] {
    return [...this.#artifacts].map(([id, { chatFormat: _format, legacyPath: _legacy, ...artifact }]) => ({
      ...artifact, id, state: 'not-installed', ...this.#states.get(id), updateAvailable: this.#updates.get(id),
    }));
  }

  artifact(id: AiArtifactModelId): ModelArtifact | undefined {
    return this.#artifacts.get(id);
  }

  state(id: AiArtifactModelId): AiModelState | undefined {
    return this.#states.get(id)?.state ?? (this.#artifacts.has(id) ? 'not-installed' : undefined);
  }

  setState(id: AiArtifactModelId, state: AiModelState, receivedBytes?: number, error?: string, route?: AssetTransferRoute): void {
    if (!this.#artifacts.has(id)) return;
    const transferRoute = route ?? this.#states.get(id)?.transferRoute;
    this.#states.set(id, { state, receivedBytes, error, transferRoute });
    this.onChange();
  }

  path(id: AiArtifactModelId): string {
    const artifact = this.#existing(id);
    return join(this.directory, artifact.legacyPath ?? `${this.#stem(id, artifact)}.gguf`);
  }

  #partial(id: AiArtifactModelId): string {
    const artifact = this.#existing(id);
    return join(this.directory, `${this.#stem(id, artifact)}.part`);
  }

  #stem(id: AiArtifactModelId, artifact: ModelArtifact): string {
    return dynamicModelId.test(id) ? id : `${id}-${artifact.sha256}`;
  }

  #existing(id: AiArtifactModelId): ModelArtifact {
    const artifact = this.artifact(id);
    if (!artifact) throw new AssetError('This model is unavailable.');
    return artifact;
  }

  initialize(): Promise<void> {
    this.#scan ??= this.#scanModels().catch(error => {
      this.#scan = undefined;
      throw error;
    });
    return this.#scan;
  }

  async ensureDirectory(): Promise<string> {
    await this.#safeDirectory(true);
    return this.directory;
  }

  async #safeDirectory(create = false): Promise<boolean> {
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const directory = await lstat(this.directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (!directory) return false;
    if (!directory.isDirectory() || directory.isSymbolicLink()) throw new AssetError('Model storage is not an ordinary local directory.');
    return true;
  }

  async #registry(): Promise<DatabaseSync> {
    await this.#safeDirectory(true);
    const file = join(this.directory, 'registry.sqlite');
    await regularFile(file);
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY, spec TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;');
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  async #save(id: AiArtifactModelId, artifact: ModelArtifact): Promise<void> {
    const db = await this.#registry();
    try {
      db.prepare('INSERT INTO artifacts (id, spec, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET spec = excluded.spec')
        .run(id, JSON.stringify(artifact), Date.now());
    } finally {
      db.close();
    }
    this.#artifacts.set(id, artifact);
  }

  async #scanModels(): Promise<void> {
    if (!await this.#safeDirectory()) return;
    if (await regularFile(join(this.directory, 'registry.sqlite'))) {
      const db = await this.#registry();
      try {
        for (const record of db.prepare('SELECT id, spec FROM artifacts ORDER BY created_at LIMIT ?').all(maxRegistryRecords)) {
          if (typeof record.id !== 'string' || typeof record.spec !== 'string') continue;
          let artifact: ModelArtifact | undefined;
          try { artifact = persistedArtifact(record.id, record.spec); }
          catch { continue; }
          if (artifact) this.#artifacts.set(record.id as AiArtifactModelId, artifact);
        }
      } finally { db.close(); }
    }
    for (const [id, artifact] of Object.entries(legacyModelRegistry)) {
      if (await regularFile(join(this.directory, artifact.legacyPath!)).catch(() => undefined)) {
        this.#artifacts.set(id as LegacyModelId, artifact);
      }
    }
    for (const [id, artifact] of this.#artifacts) {
      if (this.#operations.has(id)) continue;
      this.#operations.add(id);
      try {
        const path = this.path(id);
        if (await regularFile(path)) {
          this.setState(id, 'verifying');
          if (!await verifyFile(artifact, path)) this.setState(id, 'corrupted', undefined, 'The model failed SHA-256 verification.');
          else if (artifact.origin === 'community' && !artifact.chatFormat) await this.#activateCommunity(id, artifact, path);
          else this.setState(id, 'installed');
          continue;
        }
        const partial = await regularFile(this.#partial(id));
        if (partial && partial.size <= artifact.sizeBytes) this.setState(id, 'paused', partial.size);
      } catch (error) {
        this.setState(id, 'failed', undefined, modelFailure(error, 'The model storage could not be read.').message);
      } finally {
        this.#operations.delete(id);
      }
    }
  }

  async verifyForLoad(id: AiArtifactModelId, signal: AbortSignal): Promise<void> {
    await this.#safeDirectory();
    const artifact = this.#existing(id);
    try {
      if (!artifact.chatFormat) throw new AssetError('The model chat format is unsupported.');
      if (await verifyFile(artifact, this.path(id), signal)) return;
      this.setState(id, 'corrupted', undefined, 'The model failed SHA-256 verification.');
      throw new AssetError('The model failed SHA-256 verification.');
    } catch (error) {
      signal.throwIfAborted();
      throw modelFailure(error, 'The installed model could not be read.');
    }
  }

  async verify(id: AiArtifactModelId): Promise<void> {
    await this.initialize();
    const old = this.state(id);
    if (this.#operations.has(id) || !old || !verifiedStates.has(old)) throw new AssetError('The model is unavailable for verification.');
    this.#operations.add(id);
    try {
      await this.verifyForLoad(id, new AbortController().signal);
    } finally {
      this.#operations.delete(id);
    }
  }

  async prepareCommunity(url: string, signal?: AbortSignal): Promise<CommunityModelPreview> {
    const artifact = await inspectCommunityRepository(url, this.options.fetch, signal);
    return this.#registerCommunity(artifact, signal);
  }

  async #registerCommunity(artifact: ModelArtifact, signal?: AbortSignal): Promise<CommunityModelPreview> {
    await this.initialize();
    signal?.throwIfAborted();
    const id = `community-${artifact.sha256}` as const;
    const existing = this.#artifacts.get(id);
    if (existing) return { id, artifact: existing };
    this.#admitRegistryRecord();
    await this.#save(id, artifact);
    this.onChange();
    return { id, artifact };
  }

  async checkForUpdate(id: AiArtifactModelId, signal?: AbortSignal): Promise<ModelUpdateResult> {
    await this.initialize();
    const current = this.#existing(id);
    if (current.origin !== 'community' || !current.repository || !['installed', 'active', 'running'].includes(this.state(id) ?? '')) {
      throw new AssetError('Updates can be checked for installed community models.');
    }
    const url = new URL(`https://huggingface.co/${current.repository}/resolve/main/${encodeURIComponent(current.file)}`);
    const artifact = await inspectCommunityRepository(url.href, this.options.fetch, signal);
    signal?.throwIfAborted();
    if (this.artifact(id)?.artifactId !== current.artifactId) throw new AssetError('The installed model changed during the update check.');
    if (artifact.sha256 === current.sha256) {
      this.#updates.delete(id);
      this.onChange();
      return { available: false };
    }
    const candidate: CommunityModelPreview = { id: `community-${artifact.sha256}`, artifact };
    this.#updates.set(id, candidate);
    this.onChange();
    return { available: true, candidate };
  }

  pendingUpdate(id: AiArtifactModelId): CommunityModelPreview | undefined {
    return this.#updates.get(id);
  }

  async stageUpdate(id: AiArtifactModelId, artifactId: string): Promise<AiArtifactModelId> {
    const pending = this.#updates.get(id);
    if (!pending || pending.artifact.artifactId !== artifactId) throw new AssetError('Check again for the current model update.');
    const { id: successor, artifact } = await this.#registerCommunity(pending.artifact);
    if (artifact.artifactId !== artifactId) throw new AssetError('The update differs from the recognized publisher artifact.');
    return successor;
  }

  completeUpdate(id: AiArtifactModelId, successor: AiArtifactModelId): boolean {
    if (this.#updates.get(id)?.id !== successor || this.state(successor) !== 'installed') return false;
    this.#updates.delete(id);
    this.onChange();
    return true;
  }

  #admitRegistryRecord(): void {
    const records = [...this.#artifacts.values()].filter(model => model.origin === 'community' || model.origin === 'local');
    if (records.length >= maxRegistryRecords) throw new AssetError('Remove a saved community or local model before adding another.');
  }

  async importFile(source: string): Promise<AiArtifactModelId> {
    if (this.#importing) throw new AssetError('Another local model import is active.');
    this.#importing = true;
    const staged = join(this.directory, `import-${randomUUID()}.part`);
    try {
      await this.initialize();
      await this.#safeDirectory(true);
      if (extname(source).toLowerCase() !== '.gguf') throw new AssetError('Select a GGUF model file.');
      const sourceInfo = await regularFile(source);
      if (!sourceInfo || sourceInfo.size < 48 || sourceInfo.size > maxModelBytes) throw new AssetError('The selected model exceeds supported limits.');
      const { bavail, bsize } = await statfs(this.directory, { bigint: true });
      if (bavail * bsize < BigInt(sourceInfo.size)) throw new AssetError('Insufficient disk space to copy the model.');
      await copyFile(source, staged, constants.COPYFILE_EXCL);
      const selected = await regularFile(source);
      if (selected?.ino !== sourceInfo.ino || selected.dev !== sourceInfo.dev || selected.size !== sourceInfo.size ||
          selected.mtimeMs !== sourceInfo.mtimeMs || (await regularFile(staged))?.size !== sourceInfo.size) {
        throw new AssetError('The selected model changed while it was copied.');
      }
      const { size, sha256 } = await hashRegularFile(staged, maxModelBytes);
      const builtin = [...this.#artifacts].find(([, model]) => model.sha256 === sha256 && model.sizeBytes === size);
      const metadata = builtin?.[1].chatFormat ? undefined : await this.#readLoadableMetadata(staged);
      const id = builtin?.[0] ?? `local-${sha256}` as const;
      if (this.#operations.has(id)) throw new AssetError('The selected model already has an active operation.');
      this.#operations.add(id);
      try {
        if (!builtin && metadata) {
          this.#admitRegistryRecord();
          const file = basename(source).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 176);
          await this.#save(id, {
            artifactId: `local:sha256:${sha256}`, origin: 'local', title: file, file, sizeBytes: size, sha256,
            license: 'Unknown', integrity: 'local-fingerprint', architecture: metadata.architecture,
            quantization: metadata.quantization, parameterCount: metadata.parameterCount, chatFormat: metadata.chatFormat,
            defaultContext: Math.min(4096, Math.max(512, metadata.context ?? 2048)),
          });
        }
        const artifact = this.#existing(id);
        if (!await verifyFile(artifact, this.path(id))) await rename(staged, this.path(id));
        if (artifact.origin === 'community' && metadata) await this.#activateCommunity(id, artifact, this.path(id));
        else this.setState(id, 'installed');
        return id;
      } finally {
        this.#operations.delete(id);
      }
    } finally {
      this.#importing = false;
      await rm(staged, { force: true });
    }
  }

  async #readLoadableMetadata(path: string) {
    const metadata = await readGgufMetadata(path).catch(error => {
      throw new AssetError(error instanceof Error ? error.message : 'The GGUF could not be inspected.');
    });
    if (!metadata.chatFormat) throw new AssetError('The GGUF architecture or chat template has not been qualified for this worker.');
    return metadata;
  }

  async #activateCommunity(id: AiArtifactModelId, artifact: ModelArtifact, path: string): Promise<void> {
    try {
      const metadata = await this.#readLoadableMetadata(path);
      await this.#save(id, {
        ...artifact, architecture: metadata.architecture, chatFormat: metadata.chatFormat,
        parameterCount: metadata.parameterCount, quantization: metadata.quantization ?? artifact.quantization,
        defaultContext: Math.min(4096, Math.max(512, metadata.context ?? 2048)),
      });
      this.setState(id, 'installed');
    } catch (error) {
      this.setState(id, 'incompatible', undefined, error instanceof Error ? error.message : 'Model compatibility check failed.');
      throw error;
    }
  }

  async install(id: AiArtifactModelId): Promise<void> {
    if (this.#operations.has(id) || this.#downloads.size) throw new AssetError('A model transfer or operation is already active.');
    const artifact = this.#existing(id);
    if (!artifact.repository || artifact.origin === 'legacy') throw new AssetError('This model cannot be downloaded.');
    const controller = new AbortController();
    this.#operations.add(id);
    this.#downloads.set(id, controller);
    const partial = this.#partial(id);
    const route = this.options.fetch ? 'chromium-single-stream' : 'system-single-stream';
    try {
      this.setState(id, 'queued', undefined, undefined, route);
      await this.#safeDirectory(true);
      if (await verifyFile(artifact, this.path(id), controller.signal)) {
        if (artifact.origin === 'community' && !artifact.chatFormat) await this.#activateCommunity(id, artifact, this.path(id));
        else this.setState(id, 'installed');
        return;
      }
      controller.signal.throwIfAborted();
      await transferAsset({
        url: artifactUrl(artifact), hosts: huggingFaceAssetHosts, artifactId: artifact.artifactId,
        expectedBytes: artifact.sizeBytes, partial,
        fetch: this.options.fetch ?? ((url, options) => fetch(url, options)), route,
        limitKiB: this.options.rateLimitKiB?.() ?? 0, signal: controller.signal,
        progress: received => this.setState(id, 'downloading', received, undefined, route),
      });
      this.setState(id, 'verifying');
      if (!await verifyFile(artifact, partial, controller.signal)) {
        await rm(partial, { force: true });
        await rm(assetResumeFile(partial), { force: true });
        this.setState(id, 'corrupted', undefined, 'The downloaded model failed SHA-256 verification.');
        throw new AssetError('The downloaded model failed SHA-256 verification.');
      }
      controller.signal.throwIfAborted();
      this.setState(id, 'installing');
      await rename(partial, this.path(id));
      await rm(assetResumeFile(partial), { force: true });
      if (artifact.origin === 'community') await this.#activateCommunity(id, artifact, this.path(id));
      else this.setState(id, 'installed');
    } catch (error) {
      const retained = await regularFile(partial).catch(() => undefined);
      if (controller.signal.aborted) {
        this.setState(id, 'paused', retained?.size ?? 0);
        return;
      }
      const failure = modelFailure(error, 'The model download failed. Retry from preserved staging if the representation permits it.');
      if (!['corrupted', 'incompatible'].includes(this.state(id) ?? '')) this.setState(id, 'failed', retained?.size, failure.message);
      throw failure;
    } finally {
      this.#downloads.delete(id);
      this.#operations.delete(id);
    }
  }

  cancelDownload(id: AiArtifactModelId): void {
    this.#downloads.get(id)?.abort();
  }

  cancelAllDownloads(): void {
    for (const transfer of this.#downloads.values()) transfer.abort();
  }

  async remove(id: AiArtifactModelId): Promise<void> {
    if (this.#operations.has(id)) throw new AssetError('This model already has an active storage operation.');
    const artifact = this.#existing(id);
    this.#operations.add(id);
    try {
      this.setState(id, 'removing');
      if (await this.#safeDirectory()) {
        await rm(this.#partial(id), { force: true });
        await rm(assetResumeFile(this.#partial(id)), { force: true });
        await rm(this.path(id), { force: true });
      }
      if (artifact.origin === 'local' || artifact.origin === 'community') {
        const db = await this.#registry();
        try { db.prepare('DELETE FROM artifacts WHERE id = ?').run(id); }
        finally { db.close(); }
        this.#artifacts.delete(id);
      } else if (artifact.origin === 'legacy') this.#artifacts.delete(id);
      this.#updates.delete(id);
      if (this.#artifacts.has(id)) this.setState(id, 'not-installed');
      else {
        this.#states.delete(id);
        this.onChange();
      }
    } catch (error) {
      const failure = modelFailure(error, 'The model could not be removed.');
      this.setState(id, 'failed', undefined, failure.message);
      throw failure;
    } finally {
      this.#operations.delete(id);
    }
  }
}
