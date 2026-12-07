import { Worker } from 'node:worker_threads';
import type { TranslationPairId } from '../shared/translation-packs';

export interface BergamotBuffers {
  wasm: Buffer;
  glue: Buffer;
  model: Buffer;
  vocab: Buffer;
  targetVocab?: Buffer;
  lex: Buffer;
}

// This fixed worker receives only checked local assets and bounded plain text. The
// paired Mozilla Emscripten glue is invoked without Node or network objects in its realm.
const workerSource = `
const { parentPort, workerData } = require('node:worker_threads');
const { createContext, runInContext } = require('node:vm');
const { TextDecoder, TextEncoder } = require('node:util');
const sandbox = createContext({ setTimeout, clearTimeout, TextDecoder, TextEncoder });
const factory = runInContext(Buffer.from(workerData.files.glue).toString('utf8') + '\\nloadBergamot', sandbox, { timeout: 1000 });
new Promise((resolve, reject) => {
  const engine = factory({ wasmBinary: workerData.files.wasm, INITIAL_MEMORY: 41943040,
    print() {}, printErr() {}, onAbort() { reject(Error('Bergamot initialization failed.')); },
    onRuntimeInitialized: () => queueMicrotask(() => resolve(engine)) });
}).then(engine => {
  const config = '\\n            ' + Object.entries({ 'beam-size': 1, normalize: 1, 'word-penalty': 0, 'max-length-break': 128,
    'mini-batch-words': 1024, workspace: 128, 'max-length-factor': 2, 'skip-cost': true, 'cpu-threads': 0,
    quiet: true, 'quiet-translation': true, 'gemm-precision': 'int8shiftAlphaAll', alignment: 'soft' })
    .map(([key,value]) => key + ': ' + value).join('\\n            ') + '\\n            ';
  const alloc = (chunk, alignment) => { const memory = new engine.AlignedMemory(chunk.byteLength, alignment); memory.getByteArrayView().set(chunk); return memory; };
  const [source, target] = workerData.pair.split('-');
  const model = alloc(workerData.files.model, 256);
  const shortlist = alloc(workerData.files.lex, 64);
  const vocab = alloc(workerData.files.vocab, 64);
  const vocabulary = new engine.AlignedMemoryList();
  vocabulary.push_back(vocab);
  const targetVocab = workerData.files.targetVocab && alloc(workerData.files.targetVocab, 64);
  if (targetVocab) vocabulary.push_back(targetVocab);
  const translator = new engine.TranslationModel(source, target, config, model, shortlist, vocabulary, null);
  const service = new engine.BlockingService({ cacheSize: 0 });
  const inputs = new engine.VectorString();
  const options = new engine.VectorResponseOptions();
  inputs.push_back(workerData.text);
  options.push_back({ qualityScores: false, alignment: true, html: false });
  const results = service.translate(translator, inputs, options);
  const answer = results.get(0);
  const text = answer.getTranslatedText();
  parentPort.postMessage(typeof text === 'string' ? text.slice(0, 8000) : '');
}).catch(() => parentPort.postMessage(''));
`;

export function runBergamot(pair: TranslationPairId, text: string, files: BergamotBuffers, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerSource, { eval: true, workerData: { pair, text, files }, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    let settled = false;
    const cancelled = () => finish(new Error('Translation cancelled.'));
    const timer = setTimeout(() => finish(new Error('Offline translation timed out.')), 30000);
    function finish(error: Error | null, value?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancelled);
      void worker.terminate().catch(() => undefined);
      if (error) reject(error);
      else resolve(value!);
    }
    worker.on('error', () => finish(new Error('The offline translation worker failed.')));
    worker.once('exit', () => finish(new Error('The offline translation worker exited.')));
    worker.once('message', (value: unknown) => {
      if (typeof value !== 'string' || !value.trim() || value.length > 8000) finish(new Error('The offline translation engine returned no usable text.'));
      else finish(null, value.trim());
    });
    signal.addEventListener('abort', cancelled, { once: true });
    if (signal.aborted) cancelled();
  });
}
