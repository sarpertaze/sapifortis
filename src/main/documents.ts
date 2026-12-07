import { dialog, type BaseWindow } from 'electron';
import type { PdfDocument, Settings } from '../shared/contracts';
import { openPdfFile } from './document-files';

export { extractReader } from './document-reader';

const pdfTitles = { en: 'Open a PDF document', tr: 'PDF belgesi aç', sv: 'Öppna ett PDF-dokument' } as const;

export async function pickPdf(window: BaseWindow, language: Settings['language'] = 'en'): Promise<PdfDocument | null> {
  const result = await dialog.showOpenDialog(window, {
    title: pdfTitles[language], properties: ['openFile', 'dontAddToRecent'], filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (result.canceled || window.isDestroyed()) return null;
  const selected = result.filePaths[0];
  return selected ? openPdfFile(selected) : null;
}
