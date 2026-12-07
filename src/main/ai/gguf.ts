import { lstat, open } from 'node:fs/promises';
import type { ModelChatFormat } from './registry';

const maxHeaderBytes = 48 * 1024 * 1024;
export const maxModelBytes = 128 * 1024 ** 3;
const maxItems = 500_000;
const maxMetadata = 4_096;
const maxTensors = 65_536;
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const valueWidths = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];

// Supported GGML tensor blocks from the Windows worker. Reject untested formats
// before handing a local file to the native loader.
const tensorBlocks = new Map<number, readonly [number, number]>([
  [0, [1, 4]], [1, [1, 2]], [2, [32, 18]], [3, [32, 20]],
  [6, [32, 22]], [7, [32, 24]], [8, [32, 34]], [9, [32, 36]],
  [10, [256, 84]], [11, [256, 110]], [12, [256, 144]], [13, [256, 176]],
  [14, [256, 210]], [15, [256, 292]], [24, [1, 1]], [25, [1, 2]],
  [26, [1, 4]], [27, [1, 8]], [28, [1, 8]], [30, [1, 2]],
]);
const quantizations: Record<number, string> = {
  0: 'FP32', 1: 'FP16', 2: 'Q4_0', 3: 'Q4_1', 7: 'Q8_0', 8: 'Q5_0', 9: 'Q5_1',
  10: 'Q2_K', 11: 'Q3_K_S', 12: 'Q3_K_M', 13: 'Q3_K_L',
  14: 'Q4_K_S', 15: 'Q4_K_M', 16: 'Q5_K_S', 17: 'Q5_K_M', 18: 'Q6_K', 32: 'BF16',
};

class GgufReader {
  pos = 0;

  constructor(private readonly bytes: Buffer) {}

  take(count: number): Buffer {
    if (!Number.isSafeInteger(count) || count < 0 || count > this.bytes.length - this.pos) {
      throw new Error('The GGUF header is truncated or exceeds supported limits.');
    }
    const offset = this.pos;
    this.pos += count;
    return this.bytes.subarray(offset, this.pos);
  }

  u32(): number {
    return this.take(4).readUInt32LE();
  }

  u64(limit: number): number {
    const count = this.take(8).readBigUInt64LE();
    if (count > BigInt(limit)) throw new Error('The GGUF header contains an out-of-range value.');
    return Number(count);
  }

  string(limit = 128 * 1024): string {
    return textDecoder.decode(this.take(this.u64(limit)));
  }

  value(kind: number, keep: boolean): string | number | undefined {
    if (kind === 8) {
      const bytes = this.take(this.u64(128 * 1024));
      return keep ? textDecoder.decode(bytes) : undefined;
    }
    if (kind === 9) {
      const itemType = this.u32();
      const count = this.u64(maxItems);
      const width = valueWidths[itemType];
      if (width) this.take(width * count);
      else if (itemType === 8) {
        for (let index = 0; index < count; index++) this.take(this.u64(128 * 1024));
      } else throw new Error('The GGUF uses an unsupported metadata array type.');
      return undefined;
    }
    const width = valueWidths[kind];
    if (!width) throw new Error('The GGUF uses an unsupported metadata type.');
    const bytes = this.take(width);
    return keep && kind === 4 ? bytes.readUInt32LE() : undefined;
  }
}

export interface GgufMetadata {
  architecture: string;
  chatFormat?: ModelChatFormat;
  sizeBytes: number;
  parameterCount: number;
  context?: number;
  quantization?: string;
}

function recognizedTemplate(architecture: string, template: string): ModelChatFormat | undefined {
  if (architecture === 'gemma3' && template.includes('<start_of_turn>')) return 'gemma3';
  if (architecture === 'apertus' && template.includes('assistant')) return 'apertus';
  if (architecture === 'qwen35' && template.includes('<|im_start|>') && template.includes('<think>')) return 'qwen35';
  if (/^granite/.test(architecture) && template.includes('<|start_of_role|>')) return 'granite';
  if (/^(llama|qwen2|qwen3)$/.test(architecture) && template.includes('<|im_start|>') &&
      template.includes('<|im_end|>') && !template.includes('<think>')) return 'chatml';
  return undefined;
}

function inspectHeader(bytes: Buffer, sizeBytes: number): GgufMetadata {
  const reader = new GgufReader(bytes);
  if (reader.take(4).toString('ascii') !== 'GGUF' || reader.u32() !== 3) {
    throw new Error('Select a GGUF v3 model file.');
  }
  const tensorCount = reader.u64(maxTensors);
  const metadataCount = reader.u64(maxMetadata);
  const fields: Record<string, string | number | undefined> = Object.create(null);
  const keys = new Set<string>();
  for (let index = 0; index < metadataCount; index++) {
    const key = reader.string(256);
    if (!key || keys.has(key)) throw new Error('The GGUF contains duplicate or invalid metadata keys.');
    keys.add(key);
    const kind = reader.u32();
    if (key === 'split.count' || key === 'split.no') throw new Error('Split GGUF imports are not supported.');
    const keep = key === 'general.architecture' || key === 'general.alignment' ||
      key === 'general.file_type' || key === 'tokenizer.chat_template' || key.endsWith('.context_length');
    const value = reader.value(kind, keep);
    if (keep) fields[key] = value;
  }
  const architecture = fields['general.architecture'];
  if (!tensorCount || typeof architecture !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(architecture)) {
    throw new Error('The GGUF is missing model architecture or tensor metadata.');
  }
  const alignment = fields['general.alignment'] ?? 32;
  if (typeof alignment !== 'number' || alignment < 1 || alignment > 4_096 || (alignment & (alignment - 1)) !== 0) {
    throw new Error('The GGUF uses an unsupported tensor alignment.');
  }
  const tensors: { offset: number; bytes: number }[] = [];
  const tensorNames = new Set<string>();
  let parameterCount = 0;
  for (let index = 0; index < tensorCount; index++) {
    const name = reader.string(256);
    if (!name || tensorNames.has(name)) throw new Error('The GGUF contains duplicate or invalid tensors.');
    tensorNames.add(name);
    const dimensions = reader.u32();
    if (dimensions < 1 || dimensions > 4) throw new Error('The GGUF contains invalid tensor dimensions.');
    const row = reader.u64(maxModelBytes);
    let values = row;
    for (let axis = 1; axis < dimensions; axis++) values *= reader.u64(maxModelBytes);
    const block = tensorBlocks.get(reader.u32());
    const offset = reader.u64(sizeBytes);
    if (!block || !row || !Number.isSafeInteger(values) || values <= 0 || row % block[0] !== 0 ||
        offset % alignment !== 0 || values > maxModelBytes * 8) {
      throw new Error('The GGUF contains unsupported or out-of-range tensors.');
    }
    parameterCount += values;
    tensors.push({ offset, bytes: values / block[0] * block[1] });
  }
  if (!Number.isSafeInteger(parameterCount)) throw new Error('The GGUF tensor size exceeds supported limits.');
  const dataStart = Math.ceil(reader.pos / alignment) * alignment;
  tensors.sort((first, second) => first.offset - second.offset);
  let end = dataStart;
  for (const tensor of tensors) {
    const start = dataStart + tensor.offset;
    if (start < end || start + tensor.bytes > sizeBytes) throw new Error('The GGUF contains truncated or overlapping tensors.');
    end = start + tensor.bytes;
  }
  const template = fields['tokenizer.chat_template'];
  const context = fields[`${architecture}.context_length`];
  const quantization = fields['general.file_type'];
  return {
    architecture, sizeBytes, parameterCount,
    chatFormat: typeof template === 'string' ? recognizedTemplate(architecture, template) : undefined,
    context: typeof context === 'number' && context > 0 ? context : undefined,
    quantization: typeof quantization === 'number' ? quantizations[quantization] : undefined,
  };
}

export async function readGgufMetadata(path: string): Promise<GgufMetadata> {
  const entry = await lstat(path);
  if (!entry.isFile() || entry.size < 48 || entry.size > maxModelBytes) {
    throw new Error('Select a regular GGUF file within the supported size limit.');
  }
  const handle = await open(path, 'r');
  try {
    const file = await handle.stat();
    if (file.dev !== entry.dev || file.ino !== entry.ino || file.size !== entry.size) {
      throw new Error('The selected model changed while it was opened.');
    }
    const bytes = Buffer.allocUnsafe(Math.min(file.size, maxHeaderBytes));
    let position = 0;
    while (position < bytes.length) {
      const { bytesRead } = await handle.read(bytes, position, bytes.length - position, position);
      if (!bytesRead) throw new Error('The selected GGUF was truncated while being read.');
      position += bytesRead;
    }
    return inspectHeader(bytes, file.size);
  } finally {
    await handle.close();
  }
}
