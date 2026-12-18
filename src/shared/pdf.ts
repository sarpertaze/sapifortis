export const PDF_VIEW_LIMIT = 2 * 1024 ** 3;
export const PDF_EDIT_LIMIT = 512 * 1024 ** 2;
export const PDF_BLOCK = 1024 ** 2;

export interface PdfContent { id: string; name: string; size: number }

export function validPdfRange(size: number, start: number, end: number) {
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 &&
    end > start && end <= size && end - start <= PDF_BLOCK;
}
