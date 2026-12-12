import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';
import type { TranslationArtifact, TranslationRegistry } from './translation';

interface Disposable { delete(): void }
interface Memory extends Disposable { getByteArrayView(): Uint8Array }
interface Vector<T> extends Disposable { push_back(item: T): void }
interface Result extends Disposable { size(): number; get(index: number): { getTranslatedText(): string } }
type Model = Disposable & object;
type ResponseOptions = { qualityScores: boolean; alignment: boolean; html: boolean };
interface Bergamot {
  AlignedMemory: new (bytes: number, alignment: number) => Memory;
  AlignedMemoryList: new () => Vector<Memory>;
  TranslationModel: new (source: string, target: string, config: string, model: Memory, lex: Memory | null, vocab: Vector<Memory>, quality: null) => Model;
  BlockingService: new (options: { cacheSize: number }) => { translate(model: Model, texts: Vector<string>, options: Vector<ResponseOptions>): Result };
  VectorString: new () => Vector<string>;
  VectorResponseOptions: new () => Vector<ResponseOptions>;
}
const data = workerData as { runtimeRoot: string; registryFile: string };
const registry = JSON.parse(readFileSync(data.registryFile, 'utf8')) as TranslationRegistry;

function readVerified(file: string, spec: TranslationArtifact) {
  const bytes = readFileSync(file);
  if (bytes.length !== spec.bytes || createHash('sha256').update(bytes).digest('hex') !== spec.sha256) {
    throw new Error('Offline translation component failed integrity verification');
  }
  return bytes;
}

async function load() {
  const glue = readVerified(path.join(data.runtimeRoot, 'bergamot-translator.js'), registry.runtime.glue);
  const wasmBinary = readVerified(path.join(data.runtimeRoot, 'bergamot-translator.wasm'), registry.runtime.wasm);
  const create = runInNewContext(`${glue.toString('utf8')}\nloadBergamot`, {
    WebAssembly, TextDecoder, TextEncoder, performance, Uint8Array, ArrayBuffer,
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
  }, { filename: 'verified-bergamot-glue.js' }) as (settings: object) => Bergamot;
  const bergamot = await new Promise<Bergamot>((resolve, reject) => {
    const instance = create({ INITIAL_MEMORY: 40 * 1024 * 1024, wasmBinary, print() {}, printErr() {},
      onAbort: () => reject(new Error('The verified Bergamot runtime could not initialize')),
      onRuntimeInitialized: () => queueMicrotask(() => resolve(instance)),
    });
  });
  return { bergamot, service: new bergamot.BlockingService({ cacheSize: 0 }) };
}

let runtime: ReturnType<typeof load> | undefined;
const activeModels = new Map<string, { model: Model; memory: Disposable[] }>();

function getModel(bergamot: Bergamot, pair: string, directory: string) {
  const existing = activeModels.get(pair);
  if (existing) return existing.model;
  const specs = registry.pairs[pair];
  if (!specs?.model) throw new Error('No pinned model for this translation direction');
  if (activeModels.size >= 2) {
    const oldest = activeModels.entries().next().value;
    if (oldest) {
      oldest[1].model.delete();
      for (const item of oldest[1].memory.reverse()) item.delete();
      activeModels.delete(oldest[0]);
    }
  }
  const owned: Disposable[] = [];
  const memory = (role: string) => {
    if (!specs[role]) return null;
    const bytes = readVerified(path.join(directory, `${role}.bin`), specs[role]);
    const buffer = new bergamot.AlignedMemory(bytes.length, role === 'model' ? 256 : 64);
    owned.push(buffer);
    buffer.getByteArrayView().set(bytes);
    return buffer;
  };
  try {
    const modelBytes = memory('model');
    const lex = memory('lex');
    const vocab = new bergamot.AlignedMemoryList();
    owned.push(vocab);
    const shared = memory('vocab');
    if (shared) {
      vocab.push_back(shared);
      // Firefox's English-to-Chinese model pins separate source and target vocabularies.
      const target = memory('targetVocab');
      if (target) vocab.push_back(target);
    }
    else {
      const from = memory('srcvocab');
      const to = memory('trgvocab');
      if (!from || !to) throw new Error('Translation vocabularies are unavailable');
      vocab.push_back(from);
      vocab.push_back(to);
    }
    if (!modelBytes) throw new Error('Translation model is unavailable');
    const settings = {
      'beam-size': 1, normalize: 1.0, 'word-penalty': 0, 'max-length-break': 128, 'mini-batch-words': 1024,
      workspace: 128, 'max-length-factor': 2.0, 'skip-cost': true, 'cpu-threads': 0, quiet: true,
      'quiet-translation': true, 'gemm-precision': specs.model.url.includes('intgemm8.bin') ? 'int8shiftAll' : 'int8shiftAlphaAll', alignment: 'soft',
    };
    const config = `\n${Object.entries(settings).map(([key, value]) => `  ${key}: ${value}`).join('\n')}\n`;
    const [source, dest] = pair.split('-');
    const model = new bergamot.TranslationModel(source, dest, config, modelBytes, lex, vocab, null);
    activeModels.set(pair, { model, memory: owned });
    return model;
  } catch (error) {
    for (const item of owned.reverse()) item.delete();
    throw error;
  }
}

parentPort?.on('message', async (job: { id: string; text: string; models: { pair: string; directory: string }[] }) => {
  try {
    const { bergamot, service } = await (runtime ??= load());
    let text = job.text;
    for (const item of job.models) {
      const model = getModel(bergamot, item.pair, item.directory);
      const sources = new bergamot.VectorString();
      const options = new bergamot.VectorResponseOptions();
      let result: Result | undefined;
      try {
        sources.push_back(text);
        options.push_back({ qualityScores: false, alignment: false, html: false });
        result = service.translate(model, sources, options);
        if (result.size() !== 1) throw new Error('Translation returned no text');
        text = result.get(0).getTranslatedText();
      } finally {
        result?.delete();
        options.delete();
        sources.delete();
      }
    }
    parentPort?.postMessage({ id: job.id, text });
  } catch (error) {
    parentPort?.postMessage({ id: job.id, error: error instanceof Error ? error.message : 'Offline translation failed' });
  }
});
