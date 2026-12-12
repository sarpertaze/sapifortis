import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { change, fitText, moved, originalOrder, rotate, sheets, startEdition, step, stroke, type Mark } from '../../src/renderer/pdf-model';
import { writeEdition } from '../../src/renderer/pdf-export';

test('Page order, mark moves, undo, redo and the history cap preserve previous edits', () => {
  const pages = sheets(0, 2);
  const doc = startEdition(pages);
  assert.equal(change(doc, []), doc);
  const reordered = change(doc, [...pages].reverse(), 1);
  assert.equal(originalOrder(reordered.present.pages, 2), false);
  const back = step(reordered, false);
  assert.equal(back.present.pages, pages);
  assert.equal(step(back, true).present.index, 1);
  assert.equal(change(back, [pages[0]]).future.length, 0);
  let latest = doc;
  for (let i = 0; i < 100; i++) latest = change(latest, sheets(0, 2));
  assert.equal(latest.past.length, 60);
  const arrow: Mark = { kind: 'arrow', points: [{ x: 25, y: 60 }, { x: 90, y: 83 }], color: '#2159ce', size: 2 };
  assert.equal(stroke(arrow).length, 5);
  assert.deepEqual(moved(arrow, -90, 70, [15, 5, 100, 90]).points, [{ x: 15, y: 67 }, { x: 80, y: 90 }]);
  assert.equal(arrow.points[0].x, 25);
  assert.equal(rotate(-90), 270);
});

test('Labels stay inside cropped edges at all four rotations', () => {
  const mark: Mark = { kind: 'text', points: [{ x: 212, y: 104 }], size: 10, color: '#123456', text: 'abc' };
  const bounds = [12, 24, 212, 104];
  for (const [angle, x, y] of [[0,161,93], [90,208,53], [180,211,100], [270,201,103]]) {
    assert.deepEqual(fitText({ ...mark, angle }, bounds, 50)?.points[0], { x, y });
  }
  assert.equal(fitText(mark, bounds, 200), null);
  assert.equal(fitText({ ...mark, angle: 90 }, bounds, 81), null);
});

test('Export preserves source bytes, crop, text resources, mixed page sizes and inherited rotation', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([320,440]).setCropBox(10, 20, 245, 350);
  doc.addPage([450, 330]).setRotation(degrees(270));
  const bytes = await doc.save();
  const original = bytes.slice();
  const other = await PDFDocument.create();
  other.addPage([200, 400]);
  const files = [bytes, await other.save()];
  const pages = sheets(0, 2);
  pages[0].marks = [{ kind: 'text', text: 'İstanbul ğışç ÅÄÖ', angle: 90, color: '#2159ce', size: 12, points: [{ x: 42, y: 80 }] }];
  pages[1].turn = 90;
  const font = await readFile('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
  const data = await writeEdition({ files, pages: [pages[1], ...sheets(1, 1), pages[0]], font });
  const result = await PDFDocument.load(data);
  assert.deepEqual(bytes, original);
  assert.equal(result.getPageCount(), 3);
  assert.equal(result.getPage(0).getRotation().angle, 0);
  assert.equal(result.getPage(1).getHeight(), 400);
  assert.deepEqual(result.getPage(2).getCropBox(), { x: 10, y: 20, width: 245, height: 350 });
  assert.ok(result.getPage(2).node.Resources()?.has(PDFName.of('Font')));
  pages[0].marks[0].text = '🦊';
  await assert.rejects(writeEdition({ files, pages, font }), /not supported/);
});

test('Markup retains form fields, and restructuring forms or changing signed documents is rejected', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  doc.addPage();
  const field = doc.getForm().createTextField('city');
  field.addToPage(page);
  field.setText('Stockholm');
  const pages = sheets(0, 2);
  pages[0].marks.push({ kind: 'box', points: [{ x: 20, y: 80 }, { x: 90, y: 30 }], color: '#222222', size: 2 });
  const files = [await doc.save()];
  const result = await PDFDocument.load(await writeEdition({ files, pages }));
  assert.equal(result.getForm().getTextField('city').getText(), 'Stockholm');
  await assert.rejects(writeEdition({ files, pages: [pages[1]] }), /forms/);
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}));
  await assert.rejects(writeEdition({ files: [await doc.save()], pages }), /Signed/);
});
