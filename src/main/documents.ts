import { dialog, type BaseWindow, type WebContents } from 'electron';
import { open, copyFile, mkdtemp, rmdir, unlink, type FileHandle } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { PDF_EDIT_LIMIT, PDF_VIEW_LIMIT, validPdfRange } from '../shared/pdf';
import path from 'node:path';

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

type InputFile = { file: FileHandle; size: number; modified: number };
type OutputFile = { file: FileHandle; size: number; written: number; writing: boolean; destination: string; folder: string };
type Session = { inputs: Map<string, InputFile>; outputs: Map<string, OutputFile>; profile: string };
const sessions = new WeakMap<WebContents, Session>();

async function discard(output: OutputFile) {
  await output.file.close();
  await unlink(path.join(output.folder, 'copy.pdf'));
  await rmdir(output.folder);
}

function release(session: Session) {
  for (const entry of session.inputs.values()) void entry.file.close().catch(() => {});
  for (const output of session.outputs.values()) void discard(output).catch(() => {});
  session.inputs.clear();
  session.outputs.clear();
}

function sessionFor(sender: WebContents, profile: string) {
  let session = sessions.get(sender);
  if (!session) {
    const owned: Session = { inputs: new Map(), outputs: new Map(), profile };
    sessions.set(sender, owned);
    sender.once('destroyed', () => release(owned));
    sender.on('did-navigate', () => release(owned));
    sender.on('render-process-gone', () => release(owned));
    return owned;
  }
  if (session.profile !== profile) {
    release(session);
    session.profile = profile;
  }
  return session;
}

async function readBlock(entry: InputFile, start: number, end: number) {
  if (!validPdfRange(entry.size, start, end)) throw new Error('Invalid PDF range.');
  const stat = await entry.file.stat();
  if (stat.size !== entry.size || stat.mtimeMs !== entry.modified) throw new Error('The PDF changed. Reopen it.');
  const bytes = new Uint8Array(end - start);
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await entry.file.read(bytes, offset, bytes.length - offset, start + offset);
    if (!bytesRead) throw new Error('Incomplete PDF read.');
    offset += bytesRead;
  }
  return bytes;
}

async function openPdf(session: Session, sender: WebContents) {
  const profile = session.profile;
  const result = await dialog.showOpenDialog({ title: 'Open a PDF', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const chosen = result.filePaths[0];
  const file = await open(chosen, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 8 || stat.size > PDF_VIEW_LIMIT) throw new Error('Choose a valid PDF file up to 2 GiB.');
    const entry = { file, size: stat.size, modified: stat.mtimeMs };
    if (!hasHeader(await readBlock(entry, 0, 5))) throw new Error('Choose a valid PDF file up to 2 GiB.');
    if (sender.isDestroyed() || session.profile !== profile) throw new Error('PDF session closed.');
    const id = randomUUID();
    session.inputs.set(id, entry);
    return { id, name: path.basename(chosen), size: stat.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

function hasHeader(bytes: Uint8Array) {
  return Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from('%PDF-'));
}

// Stage only verified output. Never expose the destination path or overwrite an existing file.
async function savePdf(session: Session, sender: WebContents, input: Record<string, unknown>) {
  const profile = session.profile;
  const size = input.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 8 || size > PDF_EDIT_LIMIT)
    throw new Error('The edited PDF exceeds 512 MiB.');
  const name = typeof input.name === 'string' && /^[\p{L}\p{N}_. -]{1,100}\.pdf$/iu.test(input.name) ? input.name : 'document.pdf';
  const result = await dialog.showSaveDialog({ title: 'Save a copy', defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (result.canceled || !result.filePath) return null;
  const folder = await mkdtemp(path.join(tmpdir(), 'sapifortis-pdf-'));
  const file = await open(path.join(folder, 'copy.pdf'), 'wx', 0o600).catch(async error => { await rmdir(folder); throw error; });
  const output = { file, folder, size, destination: result.filePath, written: 0, writing: false };
  if (sender.isDestroyed() || session.profile !== profile || session.outputs.size) {
    await discard(output);
    throw new Error('PDF session unavailable.');
  }
  const id = randomUUID();
  session.outputs.set(id, output);
  return { id, name: path.basename(result.filePath) };
}

export async function pdfAction(sender: WebContents, profile: string, action: string, input: Record<string, unknown>) {
  const session = sessionFor(sender, profile);
  if (action === 'documents.openPdf') return openPdf(session, sender);
  if (action === 'documents.savePdf') return savePdf(session, sender, input);
  const { id, start, end, bytes } = input;
  if (typeof id !== 'string') throw new Error('Invalid PDF handle.');
  if (action === 'documents.closePdf') {
    const entry = session.inputs.get(id);
    session.inputs.delete(id);
    await entry?.file.close();
    const output = session.outputs.get(id);
    session.outputs.delete(id);
    if (output) await discard(output);
    return;
  }
  if (action === 'documents.readPdf') {
    const entry = session.inputs.get(id);
    if (!entry || typeof start !== 'number' || typeof end !== 'number') throw new Error('Invalid PDF handle.');
    return readBlock(entry, start, end);
  }
  const output = session.outputs.get(id);
  if (!output || output.writing || action !== 'documents.writePdf' || !(bytes instanceof Uint8Array) || start !== output.written ||
      !validPdfRange(output.size, output.written, output.written + bytes.length) || (!start && !hasHeader(bytes)))
    throw new Error('Invalid PDF output.');
  output.writing = true;
  await output.file.writeFile(bytes);
  output.written += bytes.length;
  output.writing = false;
  if (output.written !== output.size) return;
  session.outputs.delete(id);
  try {
    await output.file.close();
    await copyFile(path.join(output.folder, 'copy.pdf'), output.destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Choose a new file name. Existing files are protected.');
    throw error;
  } finally { await discard(output); }
}
