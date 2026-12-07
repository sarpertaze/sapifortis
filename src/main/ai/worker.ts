import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { dirname } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { aiVision, type AiBackend } from '../../shared/ai.js';
import type { PromptSegments } from './prompt.js';

interface Request {
  ready: boolean;
  decoder: StringDecoder;
  token: (text: string) => void;
  resolve: (result: Completion) => void;
  reject: (error: Error) => void;
  maxTokens: number;
  permitsThinking: boolean;
  final?: string;
}

interface Completion { generatedTokens: number; thinkingBudgetReached: boolean }
const maxFrame = 64 * 1024;
const maxFinalBytes = 32 * 1024;
const workerIdentity = /^sapifortis-ai\/5;(cpu|vulkan);(0|[1-9][0-9]{0,2});(text|vision)$/;
const thinkingMarkup = /(?:<|&lt;)\s*\/?\s*(?:think|thinking|analysis|reasoning)\b|\[\s*(?:thinking|analysis|reasoning)\s*\]/iu;
export type InferenceSampling = 'standard' | 'fast' | 'thinking';
const samplingCode: Record<InferenceSampling, number> = { standard: 0, fast: 1, thinking: 2 };
const workerErrors = new Set([
  'Tokenization failed.',
  'Input and output exceed the selected context size.',
  'Sampler initialization failed.',
  'Structured output initialization failed.',
  'Inference batch initialization failed.',
  'Prompt evaluation failed.',
  'Output decoding failed.',
  'Output generation failed.',
  'The installed model could not be loaded.',
  'The inference context could not be allocated.',
  'The worker memory budget could not be enforced.',
  'The processor does not support SSE4.2.',
  'The installed tokenizer does not support the Thinking markers.',
  'The Thinking budget expired before a final answer.',
  'The optional Vulkan backend could not initialize.',
  'The optional Vulkan backend could not offload the model.',
  'The pinned image projector could not be loaded.',
  'The PNG image could not be decoded.',
  'Image evaluation failed.',
]);

export class InferenceWorker {
  readonly #process: ChildProcessByStdio<Writable, Readable, null>;
  readonly #closed: Promise<void>;
  #ready = false;
  #exited = false;
  #closing = false;
  #buffer: Buffer = Buffer.alloc(0);
  #request: Request | undefined;
  #offloadedLayers = 0;

  constructor(executable: string, modelPath: string, context: number, threads: number, memoryBytes: number,
    onExit: () => void, readonly backend: AiBackend = 'cpu', private readonly projectorPath?: string) {
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => ['systemroot', 'windir'].includes(key.toLowerCase())));
    const args = [modelPath, String(context), String(threads), String(memoryBytes)];
    if (projectorPath) args.push(projectorPath);
    this.#process = spawn(executable, args, {
      cwd: dirname(executable), env, shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.#closed = new Promise((resolve) => {
      this.#process.once('close', () => {
        this.#exited = true;
        this.#reject('The local inference process stopped.');
        onExit();
        resolve();
      });
    });
    this.#process.once('error', () => this.#reject('The local inference process could not start.'));
    this.#process.stdin.on('error', () => this.#reject('The local inference process stopped accepting data.'));
    this.#process.stdout.on('error', () => this.#reject('The local inference process stopped sending data.'));
    this.#process.stdout.on('data', (chunk: Buffer) => this.#read(chunk));
  }

  get pid(): number | undefined { return this.#process.pid; }
  get offloadedLayers(): number { return this.#offloadedLayers; }

  #reject(message: string): void {
    const request = this.#request;
    this.#request = undefined;
    request?.reject(new Error(message));
  }

  #read(chunk: Buffer): void {
    if (this.#closing) return;
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    while (this.#buffer.length >= 5) {
      const kind = String.fromCharCode(this.#buffer[0]);
      const size = this.#buffer.readUInt32LE(1);
      if (size > maxFrame || !['R', 'T', 'F', 'D', 'E'].includes(kind)) {
        this.#reject('The local inference process sent an invalid response.');
        void this.stop().catch(() => undefined);
        return;
      }
      if (this.#buffer.length < 5 + size) return;
      const frame = this.#buffer.subarray(5, 5 + size);
      this.#buffer = this.#buffer.subarray(5 + size);
      if (!this.#handle(kind, frame)) {
        this.#buffer = Buffer.alloc(0);
        this.#reject('The local inference process sent an invalid response.');
        void this.stop().catch(() => undefined);
        return;
      }
      if (this.#closing) return;
    }
  }

  #handle(kind: string, frame: Buffer): boolean {
    const request = this.#request;
    if (kind === 'E') {
      if (frame.length > 256) return false;
      const message = frame.toString('utf8');
      this.#reject(workerErrors.has(message) ? message : 'Local inference failed.');
      return true;
    }
    if (kind === 'R') {
      const identity = frame.length <= 48 ? workerIdentity.exec(frame.toString('latin1')) : null;
      if (this.#ready || !identity || identity[1] !== this.backend || identity[3] !== (this.projectorPath ? 'vision' : 'text')) return false;
      const layers = Number(identity[2]);
      if (this.backend === 'cpu' ? layers !== 0 : layers < 1 || layers > 512) return false;
      this.#offloadedLayers = layers;
      this.#ready = true;
      if (request?.ready) {
        this.#request = undefined;
        request.resolve({ generatedTokens: 0, thinkingBudgetReached: false });
      }
      return true;
    }
    if (!request || request.ready) return false;
    if (kind === 'F') {
      if (!request.permitsThinking || request.final !== undefined || !frame.length || frame.length > maxFinalBytes) return false;
      try {
        const answer = new TextDecoder('utf-8', { fatal: true }).decode(frame).trim();
        if (!answer || thinkingMarkup.test(answer)) return false;
        request.final = answer;
        return true;
      } catch { return false; }
    }
    if (kind === 'T' && request.permitsThinking) return false;
    if (kind === 'D' && (frame.length !== 8 || frame.readUInt32LE() > request.maxTokens ||
      frame.readUInt32LE(4) > (request.permitsThinking ? 1 : 0) ||
      (request.permitsThinking && (!request.final || frame.readUInt32LE() === 0)))) return false;
    try {
      const text = kind === 'T' ? request.decoder.write(frame) : request.final ?? request.decoder.end();
      if (text) request.token(text);
      if (kind === 'D') {
        this.#request = undefined;
        request.resolve({ generatedTokens: frame.readUInt32LE(), thinkingBudgetReached: frame.readUInt32LE(4) === 1 });
      }
    } catch {
      this.#reject('The local response could not be delivered.');
    }
    return true;
  }

  async ready(): Promise<void> {
    if (!this.#ready) await this.#requestPromise(true, () => {});
  }

  generate(segments: PromptSegments, maxTokens: number, grammar: number, sampling: InferenceSampling,
    token: (text: string) => void, image?: Buffer): Promise<Completion> {
    if (!this.#ready || this.#exited || this.#request) throw new Error('The local inference process is unavailable or busy.');
    if (Boolean(image) !== Boolean(this.projectorPath) || (image && (!image.length || image.length > aiVision.imageMaxBytes ||
      grammar !== 0 || sampling !== 'fast'))) throw new Error('Invalid image inference request.');
    const chunks: Buffer[] = segments.map((segment) => Buffer.from(segment, 'utf8'));
    if (chunks.some(({ length }) => length > maxFrame)) throw new Error('The local AI input is too long.');
    const header = Buffer.alloc(24);
    chunks.forEach(({ length }, index) => header.writeUInt32LE(length, index * 4));
    header.writeUInt32LE(maxTokens, 12);
    header.writeUInt32LE(grammar, 16);
    header.writeUInt32LE(image ? 3 : samplingCode[sampling], 20);
    if (image) {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(image.length);
      chunks.push(size, image);
    }
    const response = this.#requestPromise(false, token, maxTokens, sampling === 'thinking');
    this.#process.stdin.write(Buffer.concat([header, ...chunks]), (error) => {
      if (error) this.#reject('The local inference process could not receive the request.');
    });
    return response;
  }

  #requestPromise(ready: boolean, token: Request['token'], maxTokens = 0, permitsThinking = false): Promise<Completion> {
    if (this.#exited) return Promise.reject(new Error('The local inference process stopped.'));
    if (this.#request) return Promise.reject(new Error('The local inference process is busy.'));
    return new Promise((resolve, reject) => {
      this.#request = { ready, decoder: new StringDecoder('utf8'), token, resolve, reject, maxTokens, permitsThinking };
    });
  }

  async stop(): Promise<void> {
    if (this.#closing) return this.#closed;
    this.#closing = true;
    this.#reject('The local AI request was cancelled.');
    if (!this.#exited) this.#process.kill();
    await this.#closed;
  }
}
