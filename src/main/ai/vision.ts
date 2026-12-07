import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { aiVision } from '../../shared/ai';
import { hashRegularFile } from '../asset-transfer';

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const localWindowsPath = /^[a-z]:[\\/]/i;
const samePath = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

async function selectedFile(path: string, extension: string) {
  if (!localWindowsPath.test(path) || extname(path).toLowerCase() !== extension) throw new Error('The chosen file type is not supported.');
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Choose a regular local file.');
  const canonical = await realpath(path);
  if (!localWindowsPath.test(canonical)) throw new Error('Choose a regular local file.');
  return { canonical, info };
}

export function boundedVisionPng(image: Buffer): boolean {
  if (image.length < 33 || image.length > aiVision.imageMaxBytes || !image.subarray(0, pngHeader.length).equals(pngHeader)) return false;
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  return width > 0 && height > 0 && width <= aiVision.imageMaxDimension && height <= aiVision.imageMaxDimension;
}

export async function readVisionPng(path: string, signal: AbortSignal): Promise<{ image: Buffer; name: string }> {
  const { canonical, info } = await selectedFile(path, '.png');
  const invalid = () => new Error('Choose one PNG image up to 2 MiB and 1024 × 1024 pixels.');
  if (info.size < 33 || info.size > aiVision.imageMaxBytes) throw invalid();
  const file = await open(canonical, 'r');
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.size !== info.size || opened.ino !== info.ino || opened.dev !== info.dev) throw invalid();
    const image = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(image, 0, image.length, 0);
    signal.throwIfAborted();
    if (bytesRead !== image.length || !boundedVisionPng(image)) throw invalid();
    return { image, name: basename(path).slice(0, 180) };
  } finally { await file.close(); }
}

export function projectorPath(modelDirectory: string): string {
  return join(modelDirectory, 'vision', `pro-f16-${aiVision.projector.sha256}.gguf`);
}

async function regularManagedProjector(path: string): Promise<boolean> {
  const directory = dirname(path);
  const [folder, file] = await Promise.all([lstat(directory), lstat(path)]);
  return folder.isDirectory() && !folder.isSymbolicLink() && file.isFile() && !file.isSymbolicLink() &&
    file.size === aiVision.projector.bytes && samePath(dirname(await realpath(path)), await realpath(directory));
}

export function projectorPresent(path: string): Promise<boolean> {
  return regularManagedProjector(path).catch(() => false);
}

export async function verifyProjector(path: string, signal: AbortSignal): Promise<void> {
  if (await projectorPresent(path)) {
    const { size, sha256 } = await hashRegularFile(path, aiVision.projector.bytes, signal);
    if (size === aiVision.projector.bytes && sha256 === aiVision.projector.sha256) return;
  }
  throw new Error('The matching Pro F16 image projector is missing or could not be verified.');
}

export async function importProjector(modelDirectory: string, source: string, signal: AbortSignal): Promise<void> {
  const path = projectorPath(modelDirectory);
  const directory = dirname(path);
  const { canonical, info } = await selectedFile(source, '.gguf');
  if (info.size !== aiVision.projector.bytes) throw new Error('Choose the exact Pro F16 image projector.');
  await mkdir(directory, { recursive: true });
  const folder = await lstat(directory);
  if (!folder.isDirectory() || folder.isSymbolicLink() ||
    !samePath(dirname(await realpath(directory)), await realpath(modelDirectory))) throw new Error('The projector storage directory is invalid.');
  const stage = join(directory, `.projector-${randomUUID()}.part`);
  try {
    // The inclusive final offset reads at most one extra byte from a growing source.
    await pipeline(createReadStream(canonical, { end: aiVision.projector.bytes }), createWriteStream(stage, { flags: 'wx' }), { signal });
    const { size, sha256 } = await hashRegularFile(stage, aiVision.projector.bytes, signal);
    if (size !== aiVision.projector.bytes || sha256 !== aiVision.projector.sha256) {
      throw new Error('The chosen projector does not match the pinned publisher SHA-256.');
    }
    signal.throwIfAborted();
    await rename(stage, path);
  } finally { await rm(stage, { force: true }); }
}
