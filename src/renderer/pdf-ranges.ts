import { getDocument, PDFDataRangeTransport } from 'pdfjs-dist';
import { PDF_BLOCK, PDF_EDIT_LIMIT, type PdfContent } from '../shared/pdf';
import { call } from './api';

export function closePdf(id: string) {
  void call('documents.closePdf', { id }).catch(() => {});
}

async function read(file: PdfContent, start: number, end: number) {
  const bytes = await call<Uint8Array>('documents.readPdf', { id: file.id, start, end });
  if (bytes.length !== end - start) throw new Error('Incomplete PDF read.');
  return bytes;
}

// PDF.js may coalesce neighbouring ranges. Keep each IPC message bounded even then.
export async function readBytes(file: PdfContent, begin = 0, end = file.size, cancelled = () => false) {
  if (end - begin <= PDF_BLOCK) return read(file, begin, end);
  const data = new Uint8Array(end - begin);
  for (let offset = begin; offset < end; offset += PDF_BLOCK) {
    if (cancelled()) throw new Error('PDF closed.');
    data.set(await read(file, offset, Math.min(end, offset + PDF_BLOCK)), offset - begin);
  }
  return data;
}

export function openRanges(file: PdfContent | Uint8Array, fail?: (error: unknown) => void) {
  let rejectRead!: (error: unknown) => void;
  const failure = new Promise<never>((_, reject) => { rejectRead = reject; });
  let stopped = false;
  let queue = Promise.resolve();
  class LocalRanges extends PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number) {
      queue = queue.then(async () => {
        if (stopped) return;
        // Avoid a full-document allocation if PDF.js tries to repair a corrupt file.
        if (end - begin > PDF_EDIT_LIMIT) throw new Error('PDF range too large to decode.');
        const chunk = file instanceof Uint8Array ? file.slice(begin, end) :
          await readBytes(file, begin, end, () => stopped);
        if (!stopped) this.onDataRange(begin, chunk);
      }).catch(error => {
        if (stopped) return;
        stopped = true;
        rejectRead(error);
        fail?.(error);
        void task.destroy().catch(() => {});
      });
    }
    override abort() { stopped = true; }
  }
  const range = new LocalRanges(file instanceof Uint8Array ? file.length : file.size, null);
  const task = getDocument({ range, rangeChunkSize: 128 * 1024, disableAutoFetch: true, disableStream: true,
    disableFontFace: true, useSystemFonts: true, enableXfa: false, useWasm: false, isOffscreenCanvasSupported: false });
  return { promise: Promise.race([task.promise, failure]), destroy: () => task.destroy() };
}

export async function saveBlocks(name: string, source: PdfContent | Uint8Array) {
  const size = source instanceof Uint8Array ? source.length : source.size;
  const result = await call<{ name: string; id: string } | null>('documents.savePdf', { name, size });
  if (!result) return null;
  try {
    for (let start = 0; start < size; start += PDF_BLOCK) {
      const end = Math.min(size, start + PDF_BLOCK);
      const bytes = source instanceof Uint8Array ? source.slice(start, end) : await read(source, start, end);
      await call('documents.writePdf', { id: result.id, start, bytes });
    }
    return result;
  } finally { closePdf(result.id); }
}
