import { BlendMode, degrees, LineCapStyle, PDFDocument, PDFName, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { box, originalOrder, rotate, stroke, type Mark, type WriteRequest } from './pdf-model';

function draw(page: PDFPage, mark: Mark, font?: PDFFont) {
  const { kind, size, points } = mark;
  const channel = (start: number) => parseInt(mark.color.slice(start, start + 2), 16) / 255;
  const color = rgb(channel(1), channel(3), channel(5));
  if (kind === 'text' && font) {
    page.drawText(mark.text!, { ...points[0], font, size, color, rotate: degrees(mark.angle ?? 0) });
  } else if (kind === 'box') {
    page.drawRectangle({ ...box(points), borderColor: color, borderWidth: size });
  } else if (kind === 'highlight') {
    page.drawRectangle({ ...box(points), color, opacity: .42, blendMode: BlendMode.Multiply });
  } else {
    const path = stroke(mark).map(({ x, y }, i) => `${i ? 'L' : 'M'} ${x.toFixed(3)} ${(-y).toFixed(3)}`).join(' ');
    page.drawSvgPath(path, { x: 0, y: 0, borderColor: color, borderWidth: size, borderLineCap: LineCapStyle.Round });
  }
}

export async function writeEdition({ files, pages, font }: WriteRequest): Promise<Uint8Array> {
  if (!pages.length) throw new Error('No pages to save.');
  const sources = new Map<number, PDFDocument>();
  for (const id of new Set(pages.map(sheet => sheet.source))) {
    const source = await PDFDocument.load(files[id], { updateMetadata: false });
    if (source.catalog.has(PDFName.of('Perms')) || source.catalog.getAcroForm()?.dict.has(PDFName.of('SigFlags'))) {
      throw new Error('Signed PDFs are read-only.');
    }
    sources.set(id, source);
  }
  const first = sources.get(0);
  const intact = first && originalOrder(pages, first.getPageCount());
  // Preserve the original catalog (including form fields and bookmarks) on markup-only saves.
  const output = intact ? first : await PDFDocument.create();
  if (!intact) {
    const copies = new Map<number, Map<number, PDFPage>>();
    for (const [id, source] of sources) {
      if (source.catalog.getAcroForm()?.getFields().length) throw new Error('Page operations are unavailable for forms.');
      const indices = pages.filter(sheet => sheet.source === id).map(sheet => sheet.page);
      const batch = await output.copyPages(source, indices);
      copies.set(id, new Map(indices.map((index, i) => [index, batch[i]])));
    }
    for (const sheet of pages) output.addPage(copies.get(sheet.source)!.get(sheet.page)!);
  }
  let typeface: PDFFont | undefined;
  if (pages.some(page => page.marks.some(mark => mark.kind === 'text'))) {
    if (!font) throw new Error('The PDF font could not be loaded.');
    output.registerFontkit(fontkit);
    typeface = await output.embedFont(font, { subset: true, features: { liga: false } });
    const supported = new Set(typeface.getCharacterSet());
    for (const sheet of pages) for (const mark of sheet.marks) {
      if (mark.text && [...mark.text].some(char => !supported.has(char.codePointAt(0)!))) {
        throw new Error('Some characters are not supported by the PDF font.');
      }
    }
  }
  pages.forEach((sheet, index) => {
    const page = output.getPage(index);
    if (sheet.turn) page.setRotation(degrees(rotate(page.getRotation().angle + sheet.turn)));
    for (const mark of sheet.marks) draw(page, mark, typeface);
  });
  return output.save({ updateFieldAppearances: false });
}
