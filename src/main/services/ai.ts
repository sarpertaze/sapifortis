import { dialog } from 'electron';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { link, lstat, mkdir, open, statfs, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { ModelImportProgress } from '../../shared/bridge';
import path from 'node:path';
import type { BrowserDataStore } from './data-store.js';
import type { ServiceContext } from './downloads.js';
import { diskSha256, LlamaWorker, type RequestedDevice } from './llama-worker.js';
import { ModelVerification } from './model-verification.js';
import { LEGACY_RECOGNITION, OFFICIAL_MODELS, modelDownloadRedirect, modelSource, type ModelPin } from './model-registry.js';
import { interpretNano, nanoMessages, nanoSchema, validateNanoOutput, type NanoProposal } from './nano-proposal.js';
import { createPublicClient, fetchPublicJson, header } from './transport.js';

const MiB = 1024 * 1024;
const MAX_MODEL = 10 * 1024 * MiB;
const HASH = /^[a-f0-9]{64}$/u;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
const ARCHITECTURES = new Set(['lfm2', 'qwen35', 'qwen35moe', 'qwen3', 'qwen2', 'nanbeige', 'gemma3',
  'llama', 'mistral', 'phi3', 'falcon-h1', 'granitehybrid', 'apertus']);
const ROUTING = ['automatic', 'selected', 'ask', 'manual'] as const;
const LANGUAGE = ['auto', 'en', 'en-US', 'tr', 'sv'] as const;
type Settings = { enabled: boolean; routing: typeof ROUTING[number]; selected: string;
  language: typeof LANGUAGE[number]; mode: 'fast' | 'thinking'; device: RequestedDevice;
  context?: number; threads?: number; tokens?: number };
const DEFAULTS: Settings = { enabled: false, selected: 'light', routing: 'ask', language: 'auto', mode: 'fast', device: 'cpu' };
type Acquisition = { status: 'downloading' | 'verifying' | 'installing' | 'paused' | 'failed'; bytes: number;
  controller?: AbortController; reason?: string; pause?: boolean };
type Scope = { profile: string; window: number; privateMode: boolean };
type Approval = Scope & { signature: string; expires: number };
type ImageGrant = Scope & { data: Buffer; expires: number };
type PendingProposal = Scope & { proposal: NanoProposal; contentsId?: number; page?: string; expires: number };

function boundedInteger(input: unknown, min: number, max: number) {
  if (typeof input !== 'number' || !Number.isInteger(input) || input < min || input > max) {
    throw new Error(`Use a whole number between ${min} and ${max}.`);
  }
  return input;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sameOwner(grant: Scope, owner: ServiceContext) {
  return grant.profile === owner.profileId && grant.window === owner.window.id && grant.privateMode === owner.privateMode;
}

function scope(owner: ServiceContext): Scope {
  return { profile: owner.profileId, window: owner.window.id, privateMode: owner.privateMode };
}

async function architecture(file: string) {
  const handle = await open(file, 'r');
  try {
    const contents = Buffer.allocUnsafe(1024 * 1024);
    const { bytesRead } = await handle.read(contents, 0, contents.length, 0);
    if (bytesRead < 24 || contents.toString('ascii', 0, 4) !== 'GGUF' ||
        ![2, 3].includes(contents.readUInt32LE(4))) throw new Error('The file is not a supported GGUF artifact.');
    const meta = contents.readBigUInt64LE(16);
    let offset = 24;
    const take = (count: number) => {
      if (!Number.isSafeInteger(count) || count < 0 || offset + count > bytesRead) throw new Error('GGUF metadata exceeds its bound.');
      const start = offset;
      offset += count;
      return start;
    };
    const u32 = () => contents.readUInt32LE(take(4));
    const u64 = () => Number(contents.readBigUInt64LE(take(8)));
    const string = () => { const size = u64(); const index = take(size); return contents.toString('utf8', index, index + size); };
    const simple = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
    for (let row = 0; row < Math.min(Number(meta), 2048); row++) {
      const key = string();
      const kind = u32();
      if (key === 'general.architecture' && kind === 8) return string();
      if (kind === 8) { take(u64()); continue; }
      if (kind === 9) {
        const type = u32();
        const length = u64();
        if (type === 8 && length <= 65_536) {
          for (let i = 0; i < length; i++) take(u64());
        } else if (simple[type]) take(length * simple[type]);
        else throw new Error('Unsupported GGUF metadata array.');
      } else if (simple[kind]) take(simple[kind]);
      else throw new Error('Unsupported GGUF metadata type.');
    }
    throw new Error('GGUF model architecture was not found.');
  } finally {
    await handle.close();
  }
}

export type ModelStatus = Awaited<ReturnType<AiService['list']>>;

export class AiService {
  private readonly active = new Map<string, Acquisition>();
  private readonly verification: ModelVerification;
  private readonly migrated = new Set<string>();
  private readonly importing = new Set<string>();
  private readonly imports = new Map<string, ModelImportProgress>();
  private readonly approvals = new Map<string, Approval>();
  private readonly images = new Map<string, ImageGrant>();
  private readonly proposals = new Map<string, PendingProposal>();
  private readonly worker: LlamaWorker;
  private generation?: Scope & { controller: AbortController };
  private closed = false;

  constructor(private readonly root: string, private readonly assetRoot: string, private readonly data: BrowserDataStore,
    private readonly notify: (profileId: string, channel: string, value: unknown, windowId?: number) => void,
    private readonly applyProposal?: (owner: ServiceContext, proposal: NanoProposal) => Promise<unknown> | unknown) {
    const vulkan = path.join(assetRoot, 'llama-vulkan');
    this.verification = new ModelVerification(data);
    this.worker = new LlamaWorker(path.join(assetRoot, 'llama'), path.join(root, 'WorkerScratch'),
      existsSync(path.join(vulkan, 'runtime.json')) ? vulkan : undefined);
  }

  private pins(profile: string) {
    return [...OFFICIAL_MODELS, ...(this.data.setting<ModelPin[]>(profile, 'model.pins') ?? [])];
  }

  private pin(profile: string, id: unknown) {
    const model = this.pins(profile).find((entry) => entry.id === id);
    if (!model) throw new Error('Unknown model artifact.');
    return model;
  }

  private directory(profile: string) {
    if (!/^[\w.-]{1,128}$/u.test(profile) || profile === '.' || profile === '..') throw new Error('Invalid model profile.');
    return path.join(this.root, 'Models', profile);
  }

  private file(profile: string, model: ModelPin) {
    if (!HASH.test(model.sha256)) throw new Error('Invalid model digest.');
    return path.join(this.directory(profile), `${model.sha256}.gguf`);
  }

  private settings(profile: string) {
    const saved = this.data.setting<Settings>(profile, 'ai.settings');
    return { ...DEFAULTS, ...saved, ...(saved?.selected === 'advanced' ? { selected: 'medium' } : {}) };
  }

  private list(profile: string) {
    const settings = this.settings(profile);
    const models = this.pins(profile).map((entry) => {
      const file = this.file(profile, entry);
      const state = this.active.get(file);
      const { installed, ready } = this.verification.status(file, entry);
      return { ...entry, label: entry.name, publisherUrl: entry.repository ? `https://huggingface.co/${entry.repository}/tree/${entry.revision}` : undefined,
        pathAvailable: installed, installed, ready, status: state?.status ??
          (this.verification.busy(file) ? 'verifying' : ready ? 'installed' : installed ? 'verification-required' : 'not-installed'),
        receivedBytes: state?.bytes, reason: state?.reason };
    });
    const worker = this.worker.availability();
    const cpuAvailable = worker.cpuAvailable && existsSync(path.join(this.assetRoot, 'llama', 'llama-server.exe'));
    const progress = this.imports.get(profile);
    const localImport = progress && (this.importing.has(profile) || models.some(m => m.id === progress.modelId && m.ready))
      ? { ...progress } : undefined;
    return { settings, models, localImport, runtime: { ...worker, cpuAvailable, state: cpuAvailable ? worker.state : 'unavailable' } };
  }

  async handle(owner: ServiceContext, action: string, input: Record<string, unknown>) {
    if (this.closed) throw new Error('Local AI is shutting down.');
    const profile = owner.profileId;
    if (action === 'models') {
      const pins = this.pins(profile);
      await Promise.all(pins.map(model => this.verification.restore(profile, this.file(profile, model), model)));
      if (this.closed) throw new Error('Local AI is shutting down.');
      // Migrate only the selected installed artifact. Never block the initial UI on a multi-GiB hash.
      if (!owner.privateMode && !this.migrated.has(profile)) {
        this.migrated.add(profile);
        const selected = this.settings(profile).selected;
        const model = pins.find(pin => pin.id === selected);
        if (model) {
          const file = this.file(profile, model);
          const { installed, ready } = this.verification.status(file, model);
          if (installed && !ready && !this.active.has(file) && !this.importing.has(profile)) {
            void this.validateInstalled(profile, model, true).catch(() => undefined).finally(() => {
              if (!this.closed) this.notify(profile, 'ai.models', this.list(profile));
            });
          }
        }
      }
      return this.list(profile);
    }
    if (action === 'run') return this.run(owner, input);
    if (action === 'apply') {
      if (typeof input.approvalToken !== 'string') throw new Error('The proposal requires approval.');
      const granted = this.proposals.get(input.approvalToken);
      if (!granted || !sameOwner(granted, owner)) throw new Error('The proposal has expired or belongs to another window.');
      this.proposals.delete(input.approvalToken);
      if (owner.window.isDestroyed() || granted.expires <= Date.now() || !this.settings(profile).enabled ||
          granted.contentsId !== owner.activeContents?.id || granted.page !== owner.activeContents?.getURL()) {
        throw new Error('The active browser page changed. Prepare the proposal again.');
      }
      if (!this.applyProposal) throw new Error('Browser actions are unavailable in this environment.');
      const result = await this.applyProposal(owner, granted.proposal);
      return { state: 'applied', proposal: granted.proposal, result };
    }
    if (action === 'stop' || action === 'unload') {
      const active = this.generation;
      if (active && !sameOwner(active, owner)) return false;
      if (active) active.controller.abort();
      else this.worker.unload();
      return true;
    }
    if (action === 'pickImage') return this.pickImage(owner);
    if (owner.privateMode) throw new Error('Open a regular window to configure, add or remove models.');
    if (action === 'search') return this.search(input.query);
    if (action === 'catalogAdd') {
      const pin = await this.catalog(input);
      this.addPin(profile, pin);
      return this.list(profile);
    }
    if (action === 'settings') {
      const settings = this.settings(profile);
      if (typeof input.enabled === 'boolean') settings.enabled = input.enabled;
      if ((ROUTING as readonly unknown[]).includes(input.routing)) settings.routing = input.routing as Settings['routing'];
      if ((LANGUAGE as readonly unknown[]).includes(input.language)) settings.language = input.language as Settings['language'];
      if (input.mode === 'fast' || input.mode === 'thinking') settings.mode = input.mode;
      if (input.device === 'cpu' || input.device === 'vulkan') {
        if (this.generation) throw new Error('Stop the active request before changing the inference device.');
        if (input.device !== settings.device) this.worker.unload();
        settings.device = input.device;
      }
      if (input.selected !== undefined) settings.selected = this.chatModel(profile, input.selected).id;
      if (input.context !== undefined) settings.context = boundedInteger(input.context, 512, 8192);
      if (input.threads !== undefined) settings.threads = boundedInteger(input.threads, 1, 16);
      if (input.tokens !== undefined) settings.tokens = boundedInteger(input.tokens, 16, 2048);
      this.data.saveSetting(profile, 'ai.settings', settings);
      if (!settings.enabled && this.generation?.profile === profile) this.generation.controller.abort();
      return this.list(profile);
    }
    if (action === 'select') {
      const model = this.chatModel(profile, input.id);
      this.data.saveSetting(profile, 'ai.settings', { ...this.settings(profile), selected: model.id });
      return this.list(profile);
    }
    if (action === 'import') {
      if (this.importing.has(profile)) throw new Error('A GGUF import is already in progress.');
      this.importing.add(profile);
      this.imports.delete(profile);
      try {
        await this.importFile(owner, input.id);
      } catch (error) {
        this.imports.delete(profile);
        throw error;
      } finally {
        this.importing.delete(profile);
        if (!this.closed) this.notify(profile, 'ai.models', this.list(profile));
      }
      return this.list(profile);
    }
    if (this.importing.has(profile) && this.imports.get(profile)?.modelId === input.id &&
        ['download', 'resume', 'remove', 'verify'].includes(action)) {
      throw new Error('A GGUF import is already in progress.');
    }
    if (action === 'download' || action === 'resume') {
      const model = this.pin(profile, input.id);
      if (!model.repository) throw new Error('This model can only be added from a local GGUF.');
      this.beginDownload(profile, model);
      return this.list(profile);
    }
    if (action === 'pause' || action === 'cancel') {
      const file = this.file(profile, this.pin(profile, input.id));
      const state = this.active.get(file);
      if (state?.controller && state.status === 'downloading') {
        state.pause = action === 'pause';
        state.controller.abort();
      } else if (action === 'cancel' && state?.status !== 'verifying' && state?.status !== 'installing') {
        await unlink(`${file}.download`).catch(() => undefined);
        this.active.delete(file);
      }
      return this.list(profile);
    }
    if (action === 'verify' || action === 'remove') {
      const model = this.pin(profile, input.id);
      const file = this.file(profile, model);
      if (action === 'verify') await this.validateInstalled(profile, model, true);
      else {
        if (this.generation || this.active.get(file)?.controller) throw new Error('Stop work before removing this model.');
        const decision = await dialog.showMessageBox(owner.window, {
          type: 'warning', message: `Remove ${model.name} from this profile?`,
          detail: 'The managed artifact for this profile will be deleted.',
          buttons: ['Cancel', 'Remove'], defaultId: 0, cancelId: 0, noLink: true,
        });
        if (decision.response !== 1 || owner.window.isDestroyed()) return this.list(profile);
        if (this.generation || this.active.get(file)?.controller) throw new Error('Stop work before removing this model.');
        this.worker.unload();
        await unlink(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
        this.verification.invalidate(profile, file, model);
        this.active.delete(file);
      }
      return this.list(profile);
    }
    throw new Error('Unsupported local AI action.');
  }

  dispose() {
    this.closed = true;
    this.verification.dispose();
    this.generation?.controller.abort();
    for (const state of this.active.values()) {
      state.pause = true;
      state.controller?.abort();
    }
    this.worker.unload();
    this.images.clear();
    this.approvals.clear();
    this.proposals.clear();
  }

  pressure() {
    if (!this.generation) this.worker.unload();
  }

  private chatModel(profile: string, id: unknown) {
    const model = this.pin(profile, id);
    if (model.architecture === 'clip') throw new Error('An image projector is an optional model dependency.');
    return model;
  }

  private recommend(profile: string, task: unknown, selected: ModelPin) {
    const target = task === 'research' ? 'pro'
      : task === 'writing' || task === 'translation' || task === 'summary' ? 'medium'
      : selected.id === 'ultra' ? 'light' : selected.id;
    const recommended = this.chatModel(profile, target);
    if (existsSync(this.file(profile, recommended))) return recommended;
    const alternative = ['light', 'medium', 'pro'].find((entry) =>
      existsSync(this.file(profile, this.chatModel(profile, entry))));
    if (alternative) return this.chatModel(profile, alternative);
    return recommended;
  }

  private async run(owner: ServiceContext, input: Record<string, unknown>) {
    const profile = owner.profileId;
    const settings = this.settings(profile);
    if (!settings.enabled) throw new Error('Enable Local AI to run an installed model.');
    if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 4000) {
      throw new Error('Enter a prompt of up to 4,000 characters.');
    }
    if (this.generation) throw new Error('A local AI request is already running.');
    const selected = this.chatModel(profile, settings.selected);
    const direct = typeof input.modelId === 'string' ? this.chatModel(profile, input.modelId) : undefined;
    if (settings.routing === 'manual' && !direct) throw new Error('Choose a model for this request.');
    const image = typeof input.imageToken === 'string' ? this.images.get(input.imageToken) : undefined;
    if (input.imageToken && (!image || !sameOwner(image, owner) || image.expires < Date.now())) {
      throw new Error('Select the PNG again for this request.');
    }
    const mode = input.mode === 'fast' || input.mode === 'thinking' ? input.mode : settings.mode;
    const browserCommand = input.task === 'control' || input.task === 'tabs' || input.task === 'bookmarks';
    let model = direct ?? selected;
    if (!direct && (settings.routing === 'automatic' || settings.routing === 'ask')) {
      model = browserCommand ? this.chatModel(profile, 'nano') : image ? this.chatModel(profile, 'medium') : mode === 'thinking'
        ? this.chatModel(profile, 'pro') : this.recommend(profile, input.task, selected);
    }
    const needsChatSwitch = selected.id === 'nano' && !browserCommand;
    if (needsChatSwitch && !direct) model = this.chatModel(profile, 'light');
    if (model.id === 'nano' && !browserCommand) {
      throw new Error('Nano is reserved for browser command proposals. Choose a text model for chat.');
    }
    if (browserCommand && (model.id !== 'nano' || mode !== 'fast' || image)) {
      throw new Error('Browser command proposals require Nano in Fast mode.');
    }
    const command = browserCommand ? interpretNano(input.prompt) : undefined;
    if (model.id === 'ultra' && !direct) throw new Error('Select Ultra explicitly for this Fast request.');
    if (mode === 'thinking' && !model.thinking) throw new Error('Thinking requires a supported Pro artifact.');
    if (image && (!model.projector || mode !== 'fast')) throw new Error('PNG analysis requires Medium in Fast mode.');
    if (needsChatSwitch || input.approvalToken !== undefined || (settings.routing === 'ask' && model.id !== selected.id)) {
      const signature = createHash('sha256').update(JSON.stringify([input.prompt, input.task, mode, model.id, input.imageToken])).digest('hex');
      const token = typeof input.approvalToken === 'string' ? input.approvalToken : '';
      const prior = this.approvals.get(token);
      if (token) this.approvals.delete(token);
      if (!prior || prior.signature !== signature || !sameOwner(prior, owner) || prior.expires < Date.now()) {
        this.pruneGrants();
        const approvalToken = randomUUID();
        this.approvals.set(approvalToken, { ...scope(owner), signature, expires: Date.now() + 120_000 });
        return { state: 'approval-required', modelId: model.id, approvalToken,
          reason: `Use ${model.name} instead of ${selected.name} for this request?` };
      }
    }
    if (input.imageToken && typeof input.imageToken === 'string') this.images.delete(input.imageToken);
    const controller = new AbortController();
    const active = { ...scope(owner), controller };
    this.generation = active;
    const stopOnClose = () => controller.abort();
    owner.window.once('closed', stopOnClose);
    try {
      const file = await this.validateInstalled(profile, model);
      controller.signal.throwIfAborted();
      const projector = image ? this.pin(profile, model.projector) : undefined;
      const projectorPath = projector ? await this.validateInstalled(profile, projector) : undefined;
      const instruction = {
        auto: 'Respond in the user’s language.',
        en: 'Answer in English.',
        'en-US': 'Answer in English.',
        tr: 'Türkçe yanıt ver.',
        sv: 'Svara på svenska.',
      }[settings.language];
      const result = await this.worker.chat({
        profile: owner.privateMode ? `${profile}/private/${owner.window.id}` : profile, modelPath: file,
        modelBytes: model.bytes, projectorPath, projectorBytes: projector?.bytes,
        context: Math.min(settings.context ?? model.context, model.context), threads: settings.threads, device: settings.device,
        tokens: command ? 64 : settings.tokens ?? (mode === 'thinking' ? 1024 : 256), thinking: mode === 'thinking',
        responseSchema: command ? nanoSchema : undefined,
        messages: command ? nanoMessages(command) : [
          { role: 'system', content: `You are a local text assistant. ${instruction} Be concise. State when you are unsure.` },
          { role: 'user', content: image ? [
            { type: 'image_url', image_url: { url: `data:image/png;base64,${image.data.toString('base64')}` } },
            { type: 'text', text: input.prompt },
          ] : input.prompt },
        ],
        signal: controller.signal,
        delta: owner.privateMode || command ? undefined : (text) =>
          this.notify(profile, 'ai.delta', { modelId: model.id, text }, owner.window.id),
      });
      if (command) {
        const proposal = validateNanoOutput(command, result.text);
        const contents = owner.activeContents;
        if (owner.window.isDestroyed() || contents?.isDestroyed() ||
            (proposal.action === 'bookmark-active' && !/^https?:\/\//iu.test(contents?.getURL() ?? ''))) {
          throw new Error('The active page is unavailable for this proposal.');
        }
        this.pruneGrants();
        const approvalToken = randomUUID();
        this.proposals.set(approvalToken, { ...scope(owner), proposal, contentsId: contents?.id,
          page: contents?.getURL(), expires: Date.now() + 120_000 });
        return { state: 'proposal', modelId: model.id, proposal, approvalToken };
      }
      return { state: 'completed', modelId: model.id, ...result };
    } finally {
      owner.window.removeListener('closed', stopOnClose);
      if (this.generation === active) this.generation = undefined;
    }
  }

  private async validateInstalled(profile: string, model: ModelPin, force = false, progress?: (bytes: number) => void) {
    const file = this.file(profile, model);
    await this.verification.verify(profile, file, model, force, progress);
    return file;
  }

  private beginDownload(profile: string, model: ModelPin) {
    const file = this.file(profile, model);
    if (this.active.get(file)?.controller) return;
    if ([...this.active.values()].filter((entry) => entry.controller).length >= 2) {
      throw new Error('Pause a model transfer before starting another.');
    }
    const controller = new AbortController();
    const state: Acquisition = { status: 'downloading', bytes: 0, controller };
    this.active.set(file, state);
    void this.download(profile, model, state, controller.signal).then(() => {
      this.active.delete(file);
    }).catch(async (error: unknown) => {
      state.status = state.pause ? 'paused' : 'failed';
      state.reason = controller.signal.aborted ? (state.pause ? undefined : 'Download cancelled.')
        : error instanceof Error ? error.message.replace(/https?:\/\/\S+/gu, '[publisher]') : 'Model transfer failed.';
      if (controller.signal.aborted && !state.pause) {
        await unlink(`${file}.download`).catch(() => undefined);
        this.active.delete(file);
      }
    }).finally(() => {
      state.controller = undefined;
      if (!this.closed) this.notify(profile, 'ai.models', this.list(profile));
    });
  }

  private async download(profile: string, model: ModelPin, state: Acquisition, signal: AbortSignal) {
    const file = this.file(profile, model);
    if (existsSync(file)) {
      await this.validateInstalled(profile, model);
      return;
    }
    const root = this.directory(profile);
    await mkdir(root, { recursive: true });
    const temporary = `${file}.download`;
    const prior = await lstat(temporary).catch(() => undefined);
    if (prior && (!prior.isFile() || prior.size > model.bytes || prior.nlink !== 1)) throw new Error('The model staging file is invalid.');
    const offset = prior?.size ?? 0;
    state.bytes = offset;
    const disk = await statfs(root, { bigint: true });
    if (BigInt(model.bytes - offset + 128 * MiB) > disk.bavail * disk.bsize) throw new Error('There is insufficient space for this model.');
    const handle = await open(temporary, prior ? 'r+' : 'wx+', 0o600);
    try {
      if (prior && (await handle.stat()).ino !== prior.ino) throw new Error('The model staging file changed.');
      for (let start = offset; start < model.bytes;) {
        signal.throwIfAborted();
        const end = Math.min(start + 32 * MiB, model.bytes) - 1;
        const range = `bytes=${start}-${end}`;
        let target = modelSource(model);
        for (let hop = 0; hop < 4; hop++) {
          const client = await createPublicClient(target, signal, false);
          try {
            const response = await client.request(target, 'GET', { range }, signal);
            if ([301, 302, 303, 307, 308].includes(response.status)) {
              const location = header(response.headers, 'location');
              response.body.destroy();
              if (!location || hop === 3) throw new Error('The publisher exceeded the allowed redirect limit.');
              target = modelDownloadRedirect(target, location);
              continue;
            }
            if (response.status !== 206 || header(response.headers, 'content-range') !== `bytes ${start}-${end}/${model.bytes}` ||
                header(response.headers, 'content-length') !== String(end - start + 1) ||
                ![undefined, 'identity'].includes(header(response.headers, 'content-encoding'))) {
              response.body.destroy();
              throw new Error(`The publisher returned an invalid model byte range (HTTP ${response.status}).`);
            }
            const beginning = start;
            let reported = 0;
            try {
              for await (const chunk of response.body) {
                signal.throwIfAborted();
                const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                if (start + buffer.length > end + 1) throw new Error('The publisher returned extra bytes.');
                let written = 0;
                while (written < buffer.length) {
                  const result = await handle.write(buffer, written, buffer.length - written, start + written);
                  if (!result.bytesWritten) throw new Error('The model staging file could not be written.');
                  written += result.bytesWritten;
                }
                start += buffer.length;
                state.bytes = start;
                if (performance.now() - reported > 650) {
                  reported = performance.now();
                  if (!this.closed) this.notify(profile, 'ai.models', this.list(profile));
                }
              }
              if (start !== end + 1) throw new Error('The publisher returned a partial model range.');
            } catch (error) {
              await handle.truncate(beginning);
              state.bytes = beginning;
              throw error;
            }
            break;
          } finally {
            client.close();
          }
        }
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    signal.throwIfAborted();
    state.status = 'verifying';
    if (!this.closed) this.notify(profile, 'ai.models', this.list(profile));
    if (await diskSha256(temporary) !== model.sha256) {
      await unlink(temporary);
      throw new Error('The model file did not match the pinned publisher checksum.');
    }
    signal.throwIfAborted();
    state.status = 'installing';
    await link(temporary, file);
    await unlink(temporary);
    await this.validateInstalled(profile, model);
  }

  private async importFile(owner: ServiceContext, id: unknown) {
    const model = id === undefined ? undefined : this.pin(owner.profileId, id);
    const dialogResult = await dialog.showOpenDialog(owner.window, {
      title: 'Select a GGUF model', properties: ['openFile'], filters: [{ name: 'GGUF model', extensions: ['gguf'] }],
    });
    if (dialogResult.canceled || !dialogResult.filePaths[0] || owner.window.isDestroyed()) return;
    const source = dialogResult.filePaths[0];
    const info = await lstat(source);
    if (!info.isFile() || info.size < 1024 || info.size > MAX_MODEL || path.extname(source).toLowerCase() !== '.gguf') {
      throw new Error('Choose a GGUF file no larger than 10 GiB.');
    }
    const progress: ModelImportProgress = { id: randomUUID(), filename: path.basename(source), modelId: model?.id,
      phase: 'reading', bytes: 0, total: info.size };
    this.imports.set(owner.profileId, progress);
    let lastReport = 0;
    const report = (bytes: number) => {
      if (this.closed) throw new Error('Local AI is shutting down.');
      if (bytes > info.size) throw new Error('The selected file changed during import.');
      progress.bytes = bytes;
      if (!bytes || performance.now() - lastReport >= 300) {
        lastReport = performance.now();
        this.notify(owner.profileId, 'ai.models', this.list(owner.profileId));
      }
    };
    report(0);
    const hash = await diskSha256(source, report);
    if (model && (info.size !== model.bytes || hash !== model.sha256)) {
      throw new Error('The selected file does not match the exact model size and SHA-256.');
    }
    const recognized = model ?? OFFICIAL_MODELS.find((entry) => entry.sha256 === hash && entry.bytes === info.size);
    const legacy = LEGACY_RECOGNITION.get(hash);
    const arch = recognized?.architecture ?? await architecture(source);
    if (!recognized && !ARCHITECTURES.has(arch)) throw new Error(`This runtime does not qualify the ${arch} architecture for import.`);
    const pin = recognized ?? {
      id: legacy?.id ?? `local-${hash.slice(0, 32)}`,
      name: legacy?.name ?? path.basename(source, path.extname(source)), tier: legacy ? 'Legacy' : 'Local',
      filename: path.basename(source), bytes: info.size, sha256: hash, source: legacy ? 'legacy' as const : 'local' as const,
      license: legacy ? 'Original publisher terms' : 'User-provided file', architecture: arch, context: 2048,
    };
    if (owner.window.isDestroyed()) throw new Error('The model picker closed before verification.');
    const file = this.file(owner.profileId, pin);
    progress.modelId = pin.id;
    if (this.active.get(file)?.controller) throw new Error('A model transfer is already in progress.');
    const existing = existsSync(file);
    if (!existing) {
      const target = `${file}.${randomUUID()}.import`;
      await mkdir(this.directory(owner.profileId), { recursive: true });
      const disk = await statfs(this.directory(owner.profileId), { bigint: true });
      if (BigInt(pin.bytes + 64 * MiB) > disk.bavail * disk.bsize) throw new Error('There is insufficient space for this model.');
      progress.phase = 'copying';
      report(0);
      const handle = await open(target, 'wx', 0o600);
      try {
        try {
          await pipeline(createReadStream(source, { highWaterMark: MiB }), async function* (chunks) {
            let copied = 0;
            for await (const chunk of chunks) {
              copied += chunk.length;
              report(copied);
              yield chunk;
            }
          }, handle.createWriteStream());
        } finally { await handle.close(); }
        progress.phase = 'checking';
        report(0);
        if (await diskSha256(target, report) !== pin.sha256) throw new Error('The selected file changed during import.');
        await link(target, file);
      } finally {
        await unlink(target).catch(() => undefined);
      }
    }
    if (!recognized) this.addPin(owner.profileId, pin);
    this.active.delete(file);
    progress.phase = 'verifying';
    report(0);
    await this.validateInstalled(owner.profileId, pin, false, report);
    progress.phase = existing ? 'existing' : 'complete';
    progress.bytes = info.size;
  }

  private addPin(profile: string, model: ModelPin) {
    const previous = this.data.setting<ModelPin[]>(profile, 'model.pins') ?? [];
    if (previous.some((entry) => entry.id === model.id) || OFFICIAL_MODELS.some((entry) => entry.sha256 === model.sha256)) return;
    if (previous.length >= 40) throw new Error('The custom model registry is full.');
    this.data.saveSetting(profile, 'model.pins', [...previous, model]);
  }

  private async search(query: unknown) {
    if (typeof query !== 'string' || !query.trim() || query.length > 120) throw new Error('Enter a public model search term.');
    const url = new URL('https://huggingface.co/api/models');
    url.search = new URLSearchParams({ search: query.trim(), filter: 'gguf', limit: '20', sort: 'downloads', direction: '-1' }).toString();
    const result = await fetchPublicJson(url, { signal: AbortSignal.timeout(12_000) });
    if (!Array.isArray(result)) throw new Error('The public model catalog returned an unexpected response.');
    return result.filter(isRecord).filter((row) => row.private === false && typeof row.id === 'string' && REPOSITORY.test(row.id))
      .slice(0, 20).map((row) => ({ id: row.id, repository: row.id, publisher: String(row.id).split('/')[0],
        name: row.id, url: `https://huggingface.co/${row.id}`, source: 'community' }));
  }

  private async catalog(input: Record<string, unknown>): Promise<ModelPin> {
    const { repository, filename } = input;
    if (typeof repository !== 'string' || !REPOSITORY.test(repository) ||
        typeof filename !== 'string' || !/^[\w.+-]{1,150}\.gguf$/iu.test(filename)) {
      throw new Error('Select an exact public GGUF repository and filename.');
    }
    const url = new URL(`https://huggingface.co/api/models/${repository}?blobs=true`);
    const value = await fetchPublicJson(url, { signal: AbortSignal.timeout(12_000), maximum: 2 * MiB });
    if (!isRecord(value) || value.private !== false || value.gated !== false || typeof value.sha !== 'string' ||
        !/^[a-f0-9]{40}$/u.test(value.sha) || !isRecord(value.gguf) ||
        typeof value.gguf.architecture !== 'string' || !ARCHITECTURES.has(value.gguf.architecture) ||
        !Array.isArray(value.siblings)) throw new Error('The publisher does not expose a supported public model.');
    const found: unknown = value.siblings.find((row: unknown) => isRecord(row) && row.rfilename === filename);
    if (!isRecord(found) || !isRecord(found.lfs) || !Number.isSafeInteger(found.size) ||
        typeof found.size !== 'number' || found.size < 1024 || found.size > MAX_MODEL ||
        found.lfs.size !== found.size || typeof found.lfs.sha256 !== 'string' || !HASH.test(found.lfs.sha256)) {
      throw new Error('The publisher did not provide a bounded immutable GGUF artifact.');
    }
    const license = isRecord(value.cardData) && typeof value.cardData.license === 'string'
      ? value.cardData.license.slice(0, 80) : 'See publisher terms';
    return { id: `community-${found.lfs.sha256.slice(0, 32)}`, repository, revision: value.sha, filename,
      name: filename, tier: 'Community', bytes: found.size, sha256: found.lfs.sha256, license,
      architecture: value.gguf.architecture, context: 2048, source: 'community' };
  }

  private pruneGrants() {
    for (const map of [this.approvals, this.images, this.proposals]) {
      for (const [key, value] of map) if (value.expires < Date.now()) map.delete(key);
      if (map.size >= 16) map.delete(map.keys().next().value!);
    }
  }

  private async pickImage(owner: ServiceContext) {
    const result = await dialog.showOpenDialog(owner.window, {
      title: 'Select a local PNG for Medium', properties: ['openFile'], filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePaths[0] || owner.window.isDestroyed()) return null;
    const file = result.filePaths[0];
    const info = await lstat(file);
    if (!info.isFile() || info.size > 2 * MiB || info.size < 33) throw new Error('Choose a PNG up to 2 MiB.');
    const handle = await open(file, 'r');
    const data = Buffer.allocUnsafe(info.size);
    try {
      const opened = await handle.stat();
      if (opened.size !== info.size || opened.ino !== info.ino || opened.dev !== info.dev ||
          (await handle.read(data, 0, data.length, 0)).bytesRead !== data.length) {
        throw new Error('The selected PNG changed during preview.');
      }
    } finally { await handle.close(); }
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (!data.subarray(0, 8).equals(signature) || data.length > 2 * MiB ||
        data.toString('ascii', 12, 16) !== 'IHDR' || width < 1 || height < 1 || width > 1024 || height > 1024) {
      throw new Error('Choose a PNG up to 1,024 pixels on each side.');
    }
    this.pruneGrants();
    const token = randomUUID();
    this.images.set(token, { ...scope(owner), data, expires: Date.now() + 120_000 });
    setTimeout(() => this.images.delete(token), 120_000).unref();
    return { token, name: path.basename(file), width, height, bytes: data.length };
  }
}
