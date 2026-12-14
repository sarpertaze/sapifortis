import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { availableParallelism, freemem } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { readBounded } from './transport.js';

const MANIFEST_SHA256 = {
  CPU: '2ec1ad87eea0cb33af4122429cda29999a3616eef414811f0cdf4463cf8aad9a',
  Vulkan: '8d456eaae6ff703b20cfb441b0b7ffe159949c29b6cfdd18d91a380bb7932db7',
};
const VERSION = '1.1.1-dev (b12977, 1579b0254)';
const HASH = /^[a-f0-9]{64}$/u;
const MiB = 1024 * 1024;
export const workerMemory = (modelBytes: number, context: number, projectorBytes = 0) =>
  modelBytes + projectorBytes + context * 96 * 1024 + 768 * MiB;
type WorkerState = 'idle' | 'loading' | 'active' | 'running' | 'unloading' | 'failed' | 'unavailable';
export type RequestedDevice = 'cpu' | 'vulkan';
type WorkerBackend = { type: 'CPU'; root: string } |
  { type: 'Vulkan'; root: string; id: string; name: string; freeBytes: number };
const execute = promisify(execFile);
type RuntimeEntry = { name: string; bytes: number; sha256: string };
type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
};
export type ChatOptions = {
  profile: string;
  modelPath: string;
  modelBytes: number;
  projectorPath?: string;
  projectorBytes?: number;
  messages: ChatMessage[];
  context: number;
  threads?: number;
  tokens: number;
  thinking: boolean;
  device?: RequestedDevice;
  responseSchema?: object;
  signal: AbortSignal;
  delta?: (text: string) => void;
};
type Running = {
  child: ChildProcess;
  port: number;
  apiKey: string;
  id: string;
  ready: Promise<void>;
  backend: WorkerBackend;
  offloadedLayers: number;
  fallbackReason?: string;
};

export async function diskSha256(file: string, progress?: (bytes: number) => void) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    hash.update(chunk);
    bytes += chunk.length;
    progress?.(bytes);
  }
  return hash.digest('hex');
}

async function verifyRuntime(root: string, backend: WorkerBackend['type']) {
  const manifestPath = path.join(root, 'runtime.json');
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.size > 32_768) throw new Error('The CPU runtime manifest is invalid.');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { files: RuntimeEntry[] };
  if (createHash('sha256').update(JSON.stringify(manifest)).digest('hex') !== MANIFEST_SHA256[backend]) {
    throw new Error(`The ${backend} runtime manifest did not match its release fingerprint.`);
  }
  const allowed = new Set(manifest.files.map(({ name }) => name));
  if (!allowed.has('llama-server.exe')) throw new Error('The CPU runtime has no inference worker.');
  for (const name of await readdir(root)) {
    if (!allowed.has(name) && name !== 'runtime.json') throw new Error('The CPU runtime directory contains an unexpected file.');
  }
  for (const entry of manifest.files) {
    if (!/^[\w.-]+$/u.test(entry.name) || !HASH.test(entry.sha256)) throw new Error('Invalid CPU runtime file metadata.');
    const file = path.join(root, entry.name);
    const info = await lstat(file);
    if (!info.isFile() || info.size !== entry.bytes || await diskSha256(file) !== entry.sha256) {
      throw new Error(`The CPU runtime failed verification for ${entry.name}.`);
    }
  }
  return path.join(root, 'llama-server.exe');
}

export function verifyCpuRuntime(root: string) { return verifyRuntime(root, 'CPU'); }

function runtimeEnvironment() {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  return { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: path.join(systemRoot, 'System32') };
}

async function qualifiedVulkan(root: string, bytes: number, signal: AbortSignal): Promise<Extract<WorkerBackend, { type: 'Vulkan' }>> {
  const binary = await verifyRuntime(root, 'Vulkan');
  const { stdout, stderr } = await execute(binary, ['--list-devices'], {
    cwd: root, windowsHide: true, env: runtimeEnvironment(), timeout: 8000, maxBuffer: 32_768,
    signal,
  });
  const lines = `${stdout}\n${stderr}`;
  const adapters = [...lines.matchAll(/^\s*(Vulkan\d{1,2}): ([^\r\n]{1,160}) \((\d+) MiB, (\d+) MiB free\)\s*$/gmu)]
    .map((entry) => ({ id: entry[1]!, name: entry[2]!, freeBytes: Number(entry[4]) * MiB }))
    .filter((entry) => Number.isSafeInteger(entry.freeBytes) && entry.freeBytes >= bytes)
    .sort((a, b) => b.freeBytes - a.freeBytes);
  if (!adapters[0]) throw new Error('No Vulkan device had enough free memory for this model and context.');
  return { type: 'Vulkan', root, ...adapters[0] };
}

function endpoint(worker: Running, route: '/health' | '/v1/chat/completions', signal: AbortSignal, body?: string) {
  return new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const client = request({ host: '127.0.0.1', port: worker.port, path: route, agent: false,
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${worker.apiKey}`,
        ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
      },
      signal,
    }, resolve);
    client.on('error', reject);
    client.end(body);
  });
}

function withoutThinking(value: string) {
  return value.replace(/<think>[\s\S]*?<\/think>/giu, '').replace(/<think>[\s\S]*$/iu, '').trim();
}

export class LlamaWorker {
  private running?: Running;
  private busy = false;
  private stopTimer?: NodeJS.Timeout;
  private state: WorkerState = 'idle';
  private error?: string;
  private inspection?: Promise<{ cpuAvailable: boolean; freeBytes: number; vulkan?: { name: string; freeBytes: number } }>;

  constructor(private readonly runtime: string, private readonly scratch: string, private readonly vulkan?: string) {}

  // Deliberately on demand: do not launch a driver probe at browser startup or during model list polling.
  hardware() {
    if (!this.inspection) {
      this.inspection = this.inspectHardware().finally(() => { this.inspection = undefined; });
    }
    return this.inspection;
  }

  private async inspectHardware() {
    if (process.platform !== 'win32' || process.arch !== 'x64') return { cpuAvailable: false, freeBytes: freemem() };
    const cpuAvailable = await verifyCpuRuntime(this.runtime).then(() => true, () => false);
    const adapter = this.vulkan && await qualifiedVulkan(this.vulkan, 0, AbortSignal.timeout(12_000)).catch(() => undefined);
    return { cpuAvailable, freeBytes: freemem(), vulkan: adapter ? { name: adapter.name, freeBytes: adapter.freeBytes } : undefined };
  }

  availability() {
    const active = this.running;
    return { state: this.state, backend: active && (active.backend.type === 'CPU' || active.offloadedLayers > 0)
      ? active.backend.type : undefined, version: VERSION,
      cpuAvailable: process.platform === 'win32' && process.arch === 'x64',
      vulkanAvailable: Boolean(this.vulkan), reason: this.error ?? active?.fallbackReason,
      deviceName: active?.backend.type === 'Vulkan' ? active.backend.name : undefined };
  }

  unload() {
    clearTimeout(this.stopTimer);
    const current = this.running;
    this.running = undefined;
    if (current) {
      this.state = 'unloading';
      current.child.kill();
    }
    this.state = 'idle';
  }

  async chat(options: ChatOptions) {
    if (this.busy) throw new Error('Another local inference is active.');
    const start = performance.now();
    const key = JSON.stringify([options.profile, options.modelPath, options.projectorPath, options.context, options.threads,
      options.thinking, options.device ?? 'cpu']);
    const required = workerMemory(options.modelBytes, options.context, options.projectorBytes);
    const reused = this.running?.id === key;
    if (!reused && this.running) this.unload();
    if (!reused && freemem() < required)
      throw new Error(`This model needs about ${Math.ceil(required / MiB)} MiB of free memory. Close other applications or choose a smaller model.`);
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The pinned CPU worker requires Windows x64.');
    this.busy = true;
    clearTimeout(this.stopTimer);
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(options.thinking ? 210_000 : 120_000)]);
    const cancel = () => this.unload();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      signal.throwIfAborted();
      if (!reused) {
        this.unload();
        this.state = 'loading';
        const cpu: WorkerBackend = { type: 'CPU', root: this.runtime };
        let selected: WorkerBackend = cpu;
        let fallbackReason: string | undefined;
        if (options.device === 'vulkan') {
          try {
            if (!this.vulkan) throw new Error('The Vulkan runtime is not available in this edition.');
            selected = await qualifiedVulkan(this.vulkan, options.modelBytes + options.context * 96 * 1024 + 768 * MiB, signal);
          } catch (error) {
            signal.throwIfAborted();
            fallbackReason = error instanceof Error && error.message.startsWith('No Vulkan device')
              ? error.message : 'The verified Vulkan runtime or its device became unavailable.';
          }
        }
        try {
          this.running = await this.start(key, options, signal, selected, fallbackReason);
          await this.running.ready;
        } catch (error) {
          signal.throwIfAborted();
          if (selected.type === 'CPU') throw error;
          this.unload();
          this.state = 'loading';
          this.running = await this.start(key, options, signal, cpu, 'Vulkan failed to load and verify offload. Running on CPU.');
        }
      }
      const worker = this.running!;
      await worker.ready;
      signal.throwIfAborted();
      if (worker !== this.running) throw new Error('The local inference worker closed.');
      this.state = 'running';
      this.error = undefined;
      const requestBody = JSON.stringify({
        messages: options.messages, max_tokens: options.tokens, stream: true, cache_prompt: false,
        temperature: 0.2, top_p: 0.9, seed: 42, stop: ['<|tool_call_start|>', '<tool_call>'],
        chat_template_kwargs: { enable_thinking: options.thinking },
        ...(options.responseSchema ? { response_format: { type: 'json_schema', schema: options.responseSchema } } : {}),
      });
      if (Buffer.byteLength(requestBody) > 3 * MiB) throw new Error('The local AI request exceeded its size limit.');
      const response = await endpoint(worker, '/v1/chat/completions', signal, requestBody);
      if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith('text/event-stream')) {
        response.destroy();
        if (response.statusCode === 400 || response.statusCode === 413)
          throw new Error('This model rejected the request. Try a shorter prompt or start a new chat.');
        throw new Error(`Local inference returned HTTP ${response.statusCode ?? 'unknown'}.`);
      }
      response.setEncoding('utf8');
      let visible = '';
      let remainder = '';
      let seen = 0;
      let firstToken = 0;
      let finishReason = '';
      let done = false;
      for await (const chunk of response) {
        seen += Buffer.byteLength(chunk);
        if (seen > 2 * MiB) throw new Error('The local worker exceeded its response limit.');
        remainder += chunk;
        const lines = remainder.split('\n');
        remainder = lines.pop() ?? '';
        if (remainder.length > 64 * 1024) throw new Error('The local worker exceeded its frame limit.');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const supplied = line.slice(6).trim();
          if (supplied === '[DONE]') { done = true; continue; }
          const frame = JSON.parse(supplied) as {
            choices?: Array<{ delta?: { content?: string }; finish_reason?: string }>;
            error?: unknown;
          };
          if (frame.error) throw new Error('The local worker returned an inference error.');
          const entry = frame.choices?.[0];
          if (entry?.finish_reason) finishReason = entry.finish_reason;
          const visiblePart = entry?.delta?.content;
          if (typeof visiblePart !== 'string' || !visiblePart) continue;
          if (!firstToken) firstToken = performance.now() - start;
          visible += visiblePart;
          if (visible.length > 32_768) throw new Error('The generated answer exceeded its text limit.');
          // Pro Thinking is withheld until its structured final output is present.
          if (!options.thinking && !/[<>]/u.test(visible)) options.delta?.(visiblePart);
        }
      }
      signal.throwIfAborted();
      if (!done || !finishReason) throw new Error('The local worker did not return a complete response.');
      const text = withoutThinking(visible);
      if (!text || (options.thinking && finishReason === 'length')) {
        throw new Error('The model exhausted its token budget before producing a complete final answer.');
      }
      this.state = 'active';
      if (options.projectorPath) this.unload();
      else this.stopTimer = setTimeout(() => this.unload(), 60_000).unref();
      return { text, backend: worker.backend.type, version: VERSION, durationMs: Math.round(performance.now() - start),
        firstTokenMs: Math.round(firstToken), warm: reused, finishReason, offloadedLayers: worker.offloadedLayers,
        deviceName: worker.backend.type === 'Vulkan' ? worker.backend.name : undefined,
        reason: worker.fallbackReason };
    } catch (error) {
      this.unload();
      this.state = options.signal.aborted ? 'idle' : 'failed';
      this.error = options.signal.aborted ? undefined : error instanceof Error ? error.message : 'Local inference failed.';
      if (options.signal.aborted) throw new Error('Local inference stopped.');
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      this.busy = false;
    }
  }

  private async start(id: string, options: ChatOptions, signal: AbortSignal, backend: WorkerBackend, fallbackReason?: string): Promise<Running> {
    const bin = await verifyRuntime(backend.root, backend.type);
    signal.throwIfAborted();
    const apiKey = randomBytes(48).toString('base64url');
    await mkdir(this.scratch, { recursive: true, mode: 0o700 });
    const directory = await mkdtemp(path.join(this.scratch, 'worker-'));
    const keyFile = path.join(directory, 'key');
    const cleanup = async () => {
      await unlink(keyFile).catch(() => undefined);
      await rmdir(directory).catch(() => undefined);
    };
    try {
      await writeFile(keyFile, apiKey, { flag: 'wx', mode: 0o600 });
      signal.throwIfAborted();
      const threads = Math.max(1, Math.min(options.threads ?? 6, availableParallelism() - 1, 16));
      const args = [
        '--offline', '--no-agent', '--no-webui', '--no-webui-mcp-proxy',
        '--api-key-file', keyFile, '--host', '127.0.0.1', '--port', '0', '--threads-http', '3',
        '--model', options.modelPath, '--ctx-size', String(options.context), '--parallel', '1',
        '--threads', String(threads), '--threads-batch', String(threads),
        '--prio', '-1', '--no-cache-prompt',
        '--reasoning', options.thinking ? 'on' : 'off', '--reasoning-format', 'deepseek',
      ];
      if (backend.type === 'CPU') args.push('--gpu-layers', '0', '--no-op-offload');
      else args.push('--device', backend.id, '--gpu-layers', 'all', '--verbosity', '4');
      if (options.thinking) args.push('--reasoning-budget', String(Math.floor(options.tokens * 0.66)));
      if (options.projectorPath) args.push('--mmproj', options.projectorPath, '--no-mmproj-offload');
      const child = spawn(bin, args, { cwd: backend.root, windowsHide: true,
        env: runtimeEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let readySignal: ((port: number) => void) | undefined;
      let failSignal: ((error: Error) => void) | undefined;
      const bound = new Promise<number>((resolve, reject) => { readySignal = resolve; failSignal = reject; });
      const current = { child, id, port: 0, apiKey, backend, offloadedLayers: 0, fallbackReason } as Running;
      let tail = '';
      function log(chunk: Buffer) {
        const lines = tail + chunk.toString('utf8');
        tail = lines.slice(-512);
        const match = /(?:^|\n)[^\r\n]*:\s+listening on http:\/\/127\.0\.0\.1:(\d{1,5})\r?\n/u.exec(lines);
        const port = Number(match?.[1]);
        if (port > 0 && port <= 65535) readySignal?.(port);
        const offload = /\bload_tensors:\s+offloaded\s+([1-9]\d{0,3})\/[1-9]\d{0,3}\s+layers to GPU\b/iu.exec(lines);
        if (backend.type === 'Vulkan' && offload) current.offloadedLayers = Number(offload[1]);
      }
      child.stdout.on('data', log);
      child.stderr.on('data', log);
      child.once('error', () => failSignal?.(new Error('The pinned CPU worker could not start.')));
      child.once('exit', (code) => {
        failSignal?.(new Error(`The local CPU worker exited with code ${code ?? 'unknown'}.`));
        if (this.running?.child === child) {
          this.running = undefined;
          this.state = 'idle';
        }
        void cleanup();
      });
      current.ready = (async () => {
        const startup = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
        current.port = await Promise.race([bound, wait(45_000, undefined, { signal: startup, ref: false })
          .then(() => { throw new Error('The CPU worker did not initialize.'); })]);
        for (;;) {
          startup.throwIfAborted();
          const response = await endpoint(current, '/health', startup);
          if (response.statusCode === 200) {
            const health = JSON.parse((await readBounded(response, 4096)).toString('utf8')) as { status?: string };
            if (health.status === 'ok') break;
          } else response.destroy();
          await wait(150, undefined, { signal: startup });
        }
        if (backend.type === 'Vulkan' && current.offloadedLayers < 1) {
          throw new Error('The local runtime did not report effective Vulkan offload.');
        }
        await cleanup();
      })();
      return current;
    } catch (error) {
      await cleanup();
      throw error;
    }
  }
}
