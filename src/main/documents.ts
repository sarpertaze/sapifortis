import { dialog, type BaseWindow } from 'electron';
import { open, writeFile } from 'node:fs/promises';
import path from 'node:path';

const maxPdf = 32 * 1024 * 1024;
const unsaved = new WeakMap<BaseWindow, string>();

export function setPdfDirty(window: BaseWindow, dirty: boolean, locale?: unknown) {
  if (dirty) unsaved.set(window, locale === 'tr' || locale === 'sv' ? locale : 'en-US');
  else unsaved.delete(window);
}

export function confirmPdfClose(window: BaseWindow) {
  const locale = unsaved.get(window);
  if (!locale) return true;
  const [message, keep, discard] = locale === 'tr'
    ? ['PDF’deki kaydedilmemiş değişiklikler silinsin mi?', 'Düzenlemeye devam et', 'Kaydetmeden kapat']
    : locale === 'sv'
      ? ['Vill du kasta osparade ändringar i PDF-filen?', 'Fortsätt redigera', 'Stäng utan att spara']
      : ['Discard unsaved PDF changes?', 'Keep editing', 'Close without saving'];
  return dialog.showMessageBoxSync(window, {
    type: 'warning', title: 'Sapifortis', message, buttons: [keep, discard], defaultId: 0, cancelId: 0,
  }) === 1;
}

function isPdf(bytes: Uint8Array) {
  return bytes.length >= 8 && bytes.length <= maxPdf && Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from('%PDF-'));
}

export async function openPdf() {
  const result = await dialog.showOpenDialog({ title: 'Open a PDF', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const chosen = result.filePaths[0];
  const file = await open(chosen, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxPdf) throw new Error('Choose a PDF file up to 32 MiB');
    const bytes = new Uint8Array(stat.size);
    const result = await file.read(bytes, 0, stat.size, 0);
    if (result.bytesRead !== stat.size || !isPdf(bytes)) throw new Error('The selected file is not a supported PDF');
    return { name: path.basename(chosen), bytes };
  } finally {
    await file.close();
  }
}

export async function savePdf(input: { name?: unknown; bytes?: unknown }) {
  if (!(input.bytes instanceof Uint8Array) || !isPdf(input.bytes)) throw new Error('No verified PDF is open');
  const name = typeof input.name === 'string' && /^[\p{L}\p{N}_. -]{1,100}\.pdf$/iu.test(input.name) ? input.name : 'document.pdf';
  const result = await dialog.showSaveDialog({ title: 'Save a copy', defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (result.canceled || !result.filePath) return null;
  try {
    await writeFile(result.filePath, input.bytes, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Choose a new file name. Existing files are protected.');
    throw error;
  }
  return { name: path.basename(result.filePath) };
}
