import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import bundle from './vulkan-bundle.json' with { type: 'json' };

export async function verifyVulkanBundle(workerPath: string, signal: AbortSignal): Promise<void> {
  const directory = dirname(workerPath);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The optional Vulkan bundle directory is invalid.');
  const canonicalDirectory = await realpath(directory);
  const worker = await lstat(workerPath);
  const canonicalWorker = await realpath(workerPath);
  if (!worker.isFile() || worker.isSymbolicLink() ||
    dirname(canonicalWorker).toLowerCase() !== canonicalDirectory.toLowerCase()) {
    throw new Error('The optional Vulkan worker path is invalid.');
  }
  for (const [name, record] of Object.entries(bundle.files)) {
    signal.throwIfAborted();
    const path = join(directory, name);
    const part = await lstat(path);
    const canonicalFile = await realpath(path);
    if (!part.isFile() || part.isSymbolicLink() || part.size !== record.bytes ||
      dirname(canonicalFile).toLowerCase() !== canonicalDirectory.toLowerCase()) {
      throw new Error('The optional Vulkan runtime failed local verification.');
    }
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
    if (hash.digest('hex') !== record.sha256) throw new Error('The optional Vulkan runtime failed SHA-256 verification.');
  }
}
