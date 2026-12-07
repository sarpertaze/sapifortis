import { lstat } from 'node:fs/promises';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import {
  aiLimits, aiVision, type AiArtifactModelId, type AiBackend, type AiGenerationMode, type AiModelChoice, type AiPreferences,
  type AiRuntimeEvent, type AiRuntimeStatus, type AiTask,
} from '../../shared/ai.js';
import { resolveAiRoute } from '../ai-policy.js';
import { LocalModelStore } from './models.js';
import { chatSegments } from './prompt.js';
import { InferenceWorker, type InferenceSampling } from './worker.js';
import { verifyVulkanBundle } from './vulkan.js';
import { importProjector, projectorPath, projectorPresent, verifyProjector } from './vision.js';

interface EngineOptions {
  modelsDir: string;
  workerPath: string;
  onChange: () => void;
  modelOptions?: ConstructorParameters<typeof LocalModelStore>[2];
}

interface RuntimeSettings {
  context?: number;
  threads?: number;
  idleMs?: number;
  preferredBackend?: AiBackend;
}

interface InferenceRequest extends RuntimeSettings {
  owner: string;
  model: AiModelChoice;
  task: AiTask;
  prompt: string;
  maxTokens?: number;
  generationMode?: AiGenerationMode;
  responseLanguage?: AiPreferences['responseLanguage'];
  image?: Buffer;
}

interface LoadedWorker {
  id: AiArtifactModelId;
  context: number;
  threads: number;
  ready: boolean;
  requestedBackend: AiBackend;
  worker: InferenceWorker;
  vision: boolean;
}

interface InferenceJob {
  owner: string;
  abort: AbortController;
  id?: AiArtifactModelId;
}

const mib = 1024 * 1024;
const loadable = new Set(['installed', 'active', 'update-available']);
const gpuModel = (id: AiArtifactModelId) => id === 'pro' || id === 'ultra' || id === 'legacy-pro';

function bounded(value: number | undefined, minimum: number, maximum: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isSafeInteger(value) ? value : fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

export function inferenceMemoryBudget(sizeBytes: number, context: number, free: number, total: number): number | null {
  const reserve = Math.max(768 * mib, Math.min(1024 * mib, Math.floor(total / 8)));
  const estimate = Math.ceil(sizeBytes * 1.12 + context * 128 * 1024 + 256 * mib);
  if (estimate > free - reserve || estimate > 24 * 1024 * mib) return null;
  // The Windows Job Object enforces private committed bytes. Host admission
  // also accounts conservatively for model-file mappings outside that limit.
  return Math.min(free - reserve, estimate + 512 * mib, 24 * 1024 * mib);
}

export class LocalAiEngine {
  readonly modelStore: LocalModelStore;
  readonly #vulkanWorkerPath: string;
  readonly #storage = new Map<AiArtifactModelId, { cancel?: AbortController }>();
  #available = false;
  #vulkanBundlePresent = false;
  #projectorReady = false;
  #probe: Promise<void> | undefined;
  #job: InferenceJob | undefined;
  #worker: LoadedWorker | undefined;
  #stopping: Promise<void> | undefined;
  #idle: NodeJS.Timeout | undefined;
  #disposed = false;

  constructor(private readonly options: EngineOptions) {
    this.modelStore = new LocalModelStore(options.modelsDir, options.onChange, options.modelOptions);
    this.#vulkanWorkerPath = join(dirname(options.workerPath), 'vulkan', 'sapifortis-ai-vulkan.exe');
  }

  async initialize(options: { scanModels?: boolean } = {}): Promise<void> {
    this.#probe ??= this.#probeWorker();
    await this.#probe;
    if (options.scanModels !== false) {
      await this.modelStore.initialize();
      const ready = await projectorPresent(projectorPath(this.modelStore.directory));
      if (ready !== this.#projectorReady) {
        this.#projectorReady = ready;
        this.options.onChange();
      }
    }
  }

  async #probeWorker(): Promise<void> {
    if (process.platform !== 'win32' || process.arch !== 'x64') return;
    [this.#available, this.#vulkanBundlePresent] = await Promise.all([this.options.workerPath, this.#vulkanWorkerPath]
      .map(path => lstat(path).then(info => info.isFile() && !info.isSymbolicLink(), () => false)));
    if (this.#available) this.options.onChange();
  }

  status(): AiRuntimeStatus {
    const worker = this.#worker?.ready ? this.#worker.worker : undefined;
    return { runtimeAvailable: this.#available, vulkanBundlePresent: this.#vulkanBundlePresent, models: this.modelStore.list(),
      ...(this.#available ? { vision: { projectorReady: this.#projectorReady } } : {}),
      ...(worker ? { backend: worker.backend, offloadedLayers: worker.offloadedLayers } : {}) };
  }

  async importVisionProjector(source: string, signal: AbortSignal): Promise<void> {
    await this.initialize({ scanModels: false });
    if (!this.#available) throw new Error('The local inference runtime is unavailable.');
    await importProjector(await this.modelStore.ensureDirectory(), source, signal);
    this.#projectorReady = true;
    this.options.onChange();
  }

  get residentModel(): AiArtifactModelId | undefined { return this.#worker?.ready ? this.#worker.id : undefined; }

  diagnostics(): { workerPid: number; backend: AiBackend; offloadedLayers: number; context: number; threads: number } | undefined {
    const loaded = this.#worker;
    const workerPid = loaded?.worker.pid;
    if (!loaded?.ready || !workerPid) return undefined;
    return { workerPid, backend: loaded.worker.backend, offloadedLayers: loaded.worker.offloadedLayers,
      context: loaded.context, threads: loaded.threads };
  }

  async install(id: AiArtifactModelId): Promise<void> {
    const operation = this.#beginStorage(id, new AbortController());
    try {
      await this.initialize();
      await this.#releaseModel(id);
      if (!operation.cancel?.signal.aborted) await this.modelStore.install(id);
    } finally {
      this.#storage.delete(id);
    }
  }

  cancelDownload(id: AiArtifactModelId): void {
    this.#storage.get(id)?.cancel?.abort();
    this.modelStore.cancelDownload(id);
  }

  cancelAllDownloads(): void {
    for (const operation of this.#storage.values()) operation.cancel?.abort();
    this.modelStore.cancelAllDownloads();
  }

  async remove(id: AiArtifactModelId): Promise<void> {
    this.#beginStorage(id);
    try {
      await this.initialize();
      await this.#releaseModel(id);
      await this.modelStore.remove(id);
    } finally {
      this.#storage.delete(id);
    }
  }

  async verify(id: AiArtifactModelId): Promise<void> {
    this.#beginStorage(id);
    try {
      await this.initialize();
      await this.#releaseModel(id);
      await this.modelStore.verify(id);
    } finally {
      this.#storage.delete(id);
    }
  }

  #beginStorage(id: AiArtifactModelId, cancel?: AbortController): { cancel?: AbortController } {
    if (this.#disposed || this.#storage.has(id)) throw new Error('This model already has an active storage operation.');
    if (this.#job?.id === id) throw new Error('Stop the active AI request before changing this model.');
    const operation = { cancel };
    this.#storage.set(id, operation);
    return operation;
  }

  async #releaseModel(id: AiArtifactModelId): Promise<void> {
    if (this.#worker?.id === id) await this.#stopWorker();
  }

  async load(id: AiArtifactModelId, loadSettings: RuntimeSettings = {}, owner = 'model-hub-load'): Promise<void> {
    await this.#runJob(owner, async job => {
      if (!loadable.has(this.modelStore.state(id) ?? '') || this.#storage.has(id)) {
        throw new Error('The requested model needs a verified installation.');
      }
      job.id = id;
      await this.#loadWorker(id, loadSettings, job.abort.signal);
      await this.#idleAfter(loadSettings.idleMs ?? 30_000);
    });
  }

  async generate(request: InferenceRequest, onEvent: (event: AiRuntimeEvent) => void): Promise<{
    model: AiArtifactModelId; generatedTokens: number; thinkingBudgetReached: boolean; backend: AiBackend;
    offloadedLayers: number; backendFallback: boolean;
  }> {
    return this.#runJob(request.owner, async job => {
      const mode = request.generationMode ?? 'fast';
      const route = resolveAiRoute({ models: this.modelStore.list().filter(model => !this.#storage.has(model.id)),
        task: request.task, requested: request.model, routingMode: 'automatic', preferred: 'auto', thinking: mode === 'thinking' });
      if (route.kind === 'denied') throw new Error('Install a supported model for this AI component.');
      const { model: id } = route;
      const artifact = this.modelStore.artifact(id);
      if (!artifact?.chatFormat) throw new Error('The model artifact or chat format is unavailable.');
      if (request.image && (request.model !== 'pro' || id !== 'pro' || request.task !== 'assistant' || mode !== 'fast')) {
        throw new Error('Image input requires explicit Pro Fast assistant mode.');
      }
      const grammar = request.task === 'control' ? 1 : request.task === 'tabs' ? 2 : 0;
      if (mode === 'thinking' && (id !== 'pro' || artifact.chatFormat !== 'qwen35' || grammar)) {
        throw new Error('Thinking needs the Pro text model and an unstructured task.');
      }
      const sampling: InferenceSampling = mode === 'thinking' ? 'thinking' : gpuModel(id) ? 'fast' : 'standard';
      job.id = id;
      const worker = await this.#loadWorker(id, request, job.abort.signal, Boolean(request.image));
      job.abort.signal.throwIfAborted();
      this.modelStore.setState(id, 'running');
      const outputBudget = Math.floor(this.#worker!.context / 2);
      const maxTokens = bounded(request.maxTokens, aiLimits.minTokens, Math.min(outputBudget, aiLimits.maxTokens), 256);
      let producedText = false;
      const completion = await worker.generate(chatSegments(artifact.chatFormat, request.task, request.prompt,
        mode, request.responseLanguage, Boolean(request.image)), maxTokens, grammar, sampling, text => {
        if (!job.abort.signal.aborted) {
          producedText ||= text.trim().length > 0;
          onEvent({ type: 'token', text });
        }
      }, request.image);
      job.abort.signal.throwIfAborted();
      if (!producedText) throw new Error('The model did not return any text.');
      this.modelStore.setState(id, 'active');
      await this.#idleAfter(request.image ? 0 : request.idleMs ?? 0);
      job.abort.signal.throwIfAborted();
      return { model: id, ...completion, backend: worker.backend, offloadedLayers: worker.offloadedLayers,
        backendFallback: gpuModel(id) && request.preferredBackend === 'vulkan' && worker.backend === 'cpu' };
    });
  }

  async #runJob<T>(owner: string, run: (job: InferenceJob) => Promise<T>): Promise<T> {
    if (this.#disposed || this.#job) throw new Error('The local inference runtime is unavailable or busy.');
    const abort = new AbortController();
    const job: InferenceJob = { owner, abort };
    this.#job = job;
    clearTimeout(this.#idle);
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      abort.abort();
      void this.#stopWorker();
    }, 180_000);
    deadline.unref();
    try {
      await this.initialize();
      abort.signal.throwIfAborted();
      if (!this.#available) throw new Error('The local inference runtime is unavailable.');
      return await run(job);
    } catch (error) {
      if (job.id || abort.signal.aborted) await this.#stopWorker();
      else if (this.#worker) await this.#idleAfter(30_000);
      if (abort.signal.aborted) {
        throw new Error(timedOut ? 'The local AI request timed out.' : 'The local AI request was cancelled.');
      }
      throw error;
    } finally {
      clearTimeout(deadline);
      this.#job = undefined;
    }
  }

  async #idleAfter(delay: number): Promise<void> {
    const idleMs = bounded(delay, 0, aiLimits.maxIdleSeconds * 1000, 0);
    if (!idleMs) return this.#stopWorker();
    this.#idle = setTimeout(() => { void this.#stopWorker(); }, idleMs);
    this.#idle.unref();
  }

  async #loadWorker(id: AiArtifactModelId, settings: RuntimeSettings, signal: AbortSignal, vision = false): Promise<InferenceWorker> {
    const artifact = this.modelStore.artifact(id);
    if (!artifact) throw new Error('The model artifact is unavailable.');
    const preferredContext = bounded(settings.context, aiLimits.minContext, aiLimits.maxContext, vision ? 1024 : artifact.defaultContext);
    const threadCap = Math.min(aiLimits.maxThreads, Math.max(1, Math.floor(availableParallelism() / 2)));
    const threads = bounded(settings.threads, 1, threadCap, 2);
    const requestedBackend = gpuModel(id) ? settings.preferredBackend ?? 'cpu' : 'cpu';
    const existing = this.#worker;
    if (existing?.ready && !this.#stopping && existing.id === id && existing.threads === threads &&
      existing.requestedBackend === requestedBackend && existing.vision === vision) {
      const reusableContext = settings.context === undefined ? existing.context <= preferredContext : existing.context === preferredContext;
      if (reusableContext) return existing.worker;
    }
    await this.#stopWorker();
    signal.throwIfAborted();
    const projector = vision ? projectorPath(this.modelStore.directory) : undefined;
    const modelBytes = artifact.sizeBytes + (projector ? aiVision.projector.bytes + 256 * mib : 0);
    const availableSettings = () => {
      const available = freemem();
      const total = totalmem();
      const lowerDefaults = settings.context === undefined ? [4096, 2048, 1024].filter(context => context < preferredContext) : [];
      for (const context of [preferredContext, ...lowerDefaults]) {
        const budget = inferenceMemoryBudget(modelBytes, context, available, total);
        if (budget !== null) return { context, budget };
      }
      throw new Error('There is not enough available memory for the selected model and context.');
    };
    availableSettings();
    this.modelStore.setState(id, 'loading');
    try {
      await this.modelStore.verifyForLoad(id, signal);
      if (projector) await verifyProjector(projector, signal);
      signal.throwIfAborted();
      const { context, budget } = availableSettings();
      if (requestedBackend === 'vulkan' && this.#vulkanBundlePresent) {
        try {
          await verifyVulkanBundle(this.#vulkanWorkerPath, signal);
          signal.throwIfAborted();
          return await this.#startWorker(id, { context, threads, budget, requestedBackend, backend: 'vulkan', projector }, signal);
        } catch {
          await this.#stopWorker();
          signal.throwIfAborted();
        }
      }
      return await this.#startWorker(id, { ...availableSettings(), threads, requestedBackend, backend: 'cpu', projector }, signal);
    } catch (error) {
      if (this.modelStore.state(id) === 'loading') this.modelStore.setState(id, 'installed');
      throw error;
    }
  }

  async #startWorker(id: AiArtifactModelId, settings: {
    context: number; threads: number; budget: number; backend: AiBackend; requestedBackend: AiBackend;
    projector?: string;
  }, signal: AbortSignal): Promise<InferenceWorker> {
    const { context, threads, budget, backend, requestedBackend, projector } = settings;
    const executable = backend === 'vulkan' ? this.#vulkanWorkerPath : this.options.workerPath;
    this.modelStore.setState(id, 'loading');
    const worker = new InferenceWorker(executable, this.modelStore.path(id), context, threads,
      budget, () => this.#workerExited(worker), backend, projector);
    const loaded = { id, context, threads, worker, requestedBackend, ready: false, vision: Boolean(projector) };
    this.#worker = loaded;
    const startupTimeout = backend === 'vulkan' ? setTimeout(() => { void worker.stop(); }, 25_000) : undefined;
    try {
      await worker.ready();
      signal.throwIfAborted();
      loaded.ready = true;
      this.modelStore.setState(id, 'active');
      return worker;
    } finally { clearTimeout(startupTimeout); }
  }

  #workerExited(worker: InferenceWorker): void {
    if (this.#worker?.worker !== worker) return;
    const { id } = this.#worker;
    this.#worker = undefined;
    if (['loading', 'active', 'running', 'unloading'].includes(this.modelStore.state(id) ?? '')) {
      this.modelStore.setState(id, 'installed');
    }
  }

  async #stopWorker(): Promise<void> {
    clearTimeout(this.#idle);
    if (this.#worker && !this.#stopping) {
      const { worker, id } = this.#worker;
      if (['loading', 'active', 'running'].includes(this.modelStore.state(id) ?? '')) this.modelStore.setState(id, 'unloading');
      this.#stopping = worker.stop().finally(() => { this.#stopping = undefined; });
    }
    await this.#stopping;
  }

  cancel(owner: string): void {
    if (this.#job?.owner !== owner) return;
    this.#job.abort.abort();
    void this.#stopWorker();
  }

  async unload(id?: AiArtifactModelId): Promise<void> {
    if (id && this.#job?.id !== id && this.#worker?.id !== id) return;
    this.#job?.abort.abort();
    await this.#stopWorker();
  }

  dispose(): void {
    this.#disposed = true;
    this.cancelAllDownloads();
    void this.unload();
  }
}
