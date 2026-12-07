import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { PdfDocument } from '../shared/contracts';

export async function readSelectedFile(path: string, maxBytes: number, label: string): Promise<Buffer<ArrayBuffer>> {
  const selected = await lstat(path);
  if (!selected.isFile() || selected.size < 1 || selected.size > maxBytes) {
    throw new Error(`Select a regular ${label} file of at most ${maxBytes / (1024 * 1024)} MiB.`);
  }
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || selected.dev !== opened.dev || selected.ino !== opened.ino || selected.size !== opened.size) {
      throw new Error(`The selected ${label} file changed while opening.`);
    }
    const data = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const finished = await file.stat();
    if (offset !== data.length || opened.size !== finished.size || opened.mtimeMs !== finished.mtimeMs) {
      throw new Error(`The selected ${label} file changed while reading.`);
    }
    return data;
  } finally {
    await file.close();
  }
}

export async function openPdfFile(path: string): Promise<PdfDocument> {
  if (extname(path).toLowerCase() !== '.pdf') throw new Error('Select a PDF document.');
  const buffer = await readSelectedFile(path, 32 * 1024 * 1024, 'PDF');
  if (!/%PDF-(?:1\.[0-7]|2\.0)(?:\r|\n)/u.test(buffer.subarray(0, 1024).toString('latin1'))) {
    throw new Error('The file does not have a supported PDF header.');
  }
  const name = basename(path).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '').slice(0, 255);
  return { name: name || 'document.pdf', bytes: buffer };
}
