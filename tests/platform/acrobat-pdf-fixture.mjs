import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

export function createAcrobatPdfFixture() {
  const marker = 'SAPIFORTIS PDF QUARTZ 7N4K';
  const page = { count: 1, widthPt: 288, heightPt: 192 };
  const rectangles = [
    { xPt: 28, yPt: 24, widthPt: 54, heightPt: 70, rgb: [16, 141, 157] },
    { xPt: 156, yPt: 46, widthPt: 96, heightPt: 42, rgb: [179, 59, 146] },
  ];
  const rectangleCommands = rectangles.map(({ xPt, yPt, widthPt, heightPt, rgb }) => {
    const fill = rgb.map((channel) => (channel / 255).toFixed(8)).join(' ');
    return `${fill} rg\n${xPt} ${yPt} ${widthPt} ${heightPt} re f`;
  });
  const content = [
    `1 g\n0 0 ${page.widthPt} ${page.heightPt} re f`,
    ...rectangleCommands,
    `0 g\nBT\n/F1 14 Tf\n28 145 Td\n(${marker}) Tj\nET\n`,
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.widthPt} ${page.heightPt}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}endstream`,
  ];
  let document = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document, 'ascii'));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const crossReference = Buffer.byteLength(document, 'ascii');
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`;
  const pdf = Buffer.from(document, 'ascii');
  return { pdf, marker, sha256: createHash('sha256').update(pdf).digest('hex'), page, rectangles };
}

export async function writeAcrobatPdfFixture(destination) {
  const fixture = createAcrobatPdfFixture();
  await writeFile(destination, fixture.pdf, { flag: 'wx' });
  return fixture;
}
