// Run with Node after npm run build. Only the file picker is substituted.
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const wait = require('node:timers/promises').setTimeout;
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const { electron } = require('../../engine-lock.json');
  const result = require('node:child_process').spawnSync(path.join(root, '.cache/electron', electron, 'electron.exe'),
    [__filename], { windowsHide: true, stdio: 'inherit', timeout: 120000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, dialog, webContents } = require('electron');
const { PDFDocument } = require('pdf-lib');
const MiB = 1024 ** 2;
app.setAppPath(root);
process.argv.push('--temporary-profile', '--hidden-test-window', '--offscreen-shell', '--locale=en-US');
let picked, transferred = 0, peakRead = 0;
const open = fs.open;
fs.open = async (...args) => {
  const handle = await open(...args);
  if (args[0] === picked && args[1] === 'r') {
    const read = handle.read.bind(handle);
    handle.read = async (...params) => {
      const result = await read(...params);
      transferred += result.bytesRead;
      peakRead = Math.max(peakRead, result.bytesRead);
      return result;
    };
  }
  return handle;
};
require(path.join(root, 'dist/main.cjs'));

// An unused sparse stream tests exact file sizes without allocating the padding in JS.
async function fixture(name, size) {
  const pdf = await PDFDocument.create();
  pdf.addPage([480, 600]).drawText('Large PDF test', { x: 35, y: 450 });
  pdf.context.register(pdf.context.stream(Buffer.from('SPARSE_DATA')));
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
  const start = bytes.indexOf('SPARSE_DATA');
  const xref = bytes.indexOf('xref');
  const tail = offset => Buffer.from(bytes.subarray(start + 11).toString('latin1')
    .replace(/startxref\s+\d+/, 'startxref\n' + (offset + xref - start - 11)), 'latin1');
  const pos = size - tail(size).length;
  const head = length => Buffer.from(bytes.subarray(0, start).toString('latin1')
    .replace(/\/Length 11\n>>\nstream\n$/, '/Length ' + length + '\n>>\nstream\n'), 'latin1');
  const prefix = head(pos - head(size).length);
  assert.ok(prefix.includes('/Length ' + (pos - prefix.length)));
  const file = await open(name, 'wx');
  try {
    await file.write(prefix);
    await file.write(tail(pos), 0, tail(pos).length, pos);
    assert.equal((await file.stat()).size, size);
  } finally { await file.close(); }
}

async function until(label, fn) {
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await wait(80);
  }
  throw Error('Timed out: ' + label);
}

async function run(dir) {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  const shell = await until('shell', () => webContents.getAllWebContents().find(c => c.getURL() === 'sapifortis://app/index.html'));
  require('electron').BaseWindow.getAllWindows()[0].setContentSize(1200, 850);
  shell.on('console-message', e => { if (e.level === 'error') console.error(e.message.slice(0,300)); });
  const js = code => shell.executeJavaScript(code, true);
  const click = selector => until(selector, () => js('(()=>{const b=document.querySelector('+JSON.stringify(selector)+');if(b&&!b.matches(":disabled")){b.click();return true}})()'));
  await click('.onboarding [lang="en-US"]');
  await click('.onboarding .primary');
  await click('.nav-row button[aria-haspopup=menu]');
  await until('PDF Studio', () => js('(()=>{const b=[...document.querySelectorAll("[role=menuitem]")].find(b=>b.textContent.trim()==="PDF Studio");b?.click();return !!b})()'));
  await until('start', () => js('!!document.querySelector(".pdf-start")'));
  const workingSet = () => app.getAppMetrics().find(m => m.pid === shell.getOSProcessId()).memory.workingSetSize;
  const baseline = workingSet();
  for (const size of [512 * MiB, 512 * MiB + 1, 2048 * MiB, 2048 * MiB + 1]) {
    picked = path.join(dir, size + '.pdf');
    await fixture(picked, size);
    transferred = 0;
    await click('.pdf-start button, .pdf-file [data-action=folder]');
    if (size > 2048 * MiB) {
      await until('oversize refusal', () => js('document.querySelector(".panel-pdf").innerText.includes("up to 2 GiB")'));
      assert.equal(transferred, 0);
      break;
    }
    await until('ready ' + size, () => js('document.querySelector(".pdf-file strong")?.textContent === "'+size+'.pdf" && document.querySelector(".pdf-paper")?.getAttribute("aria-busy")==="false"'));
    await wait(350);
    const locked = size > 512 * MiB;
    for (const action of ['text','merge','save']) {
      assert.equal(await js('document.querySelector(".pdf-studio [data-action='+action+']").matches(":disabled")'), locked);
    }
    assert.ok(transferred > 5 && transferred < 4 * MiB);
    assert.ok(peakRead <= MiB);
    console.log({ size, transferred, peakRead, workingSetDeltaKiB: workingSet() - baseline, locked });
    if (!locked) {
      await click('.pdf-bottom [data-action=merge]');
      await until('combined limit', () => js('document.querySelector(".panel-pdf").innerText.includes("combined input exceeds 512 MiB")'));
    }
  }
  const merged = path.join(dir, 'merged.pdf');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: merged });
  for (const part of ['first','second']) {
    picked = path.join(dir, part + '.pdf');
    await fixture(picked, 256 * MiB);
    await click(part === 'first' ? '.pdf-file [data-action=folder]' : '.pdf-bottom [data-action=merge]');
    await until(part, () => js(part === 'first'
      ? 'document.querySelector(".pdf-file strong")?.textContent==="first.pdf" && !!document.querySelector(".pdf-paper[aria-busy=false]")'
      : 'document.querySelectorAll(".pdf-thumbs button").length===2'));
  }
  await click('.pdf-file [data-action=save]');
  await click('dialog.app-confirm[open] button[data-action="accept"]');
  await until('merge saved', () => js('!document.querySelector(".pdf-dirty") && !!document.querySelector(".pdf-studio[aria-busy=false]")'));
  assert.equal((await PDFDocument.load(await fs.readFile(merged))).getPageCount(), 2);
  console.log('PASS 256 + 256 MiB merge and reopen');
  picked = path.join(dir, 'editable.pdf');
  await fixture(picked, 40 * MiB);
  const edited = path.join(dir, 'rotated.pdf');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: edited });
  await click('.pdf-file [data-action=folder]');
  await until('editable', () => js('document.querySelector(".pdf-file strong")?.textContent==="editable.pdf" && !!document.querySelector(".pdf-paper[aria-busy=false]")'));
  await click('.pdf-bottom [data-action=rotate]');
  await until('rotated', () => js('!!document.querySelector(".pdf-dirty")'));
  await click('.pdf-file [data-action=save]');
  await until('saved rotation', () => js('!document.querySelector(".pdf-dirty") && !!document.querySelector(".pdf-studio[aria-busy=false]")'));
  assert.ok((await fs.stat(edited)).size > 32 * MiB);
  assert.equal((await PDFDocument.load(await fs.readFile(edited))).getPage(0).getRotation().angle, 90);
  console.log('PASS 40 MiB edit, chunked save and reopen');
  const book = await PDFDocument.create();
  for (let i = 0; i < 400; i++) book.addPage([450, 600]);
  picked = path.join(dir, 'book.pdf');
  await fs.writeFile(picked, await book.save(), { flag: 'wx' });
  await click('.pdf-file [data-action=folder]');
  await until('book', () => js('document.querySelector(".pdf-file strong")?.textContent==="book.pdf"'));
  await js('const rail=document.querySelector(".pdf-rail"); rail.scrollTop=rail.scrollHeight');
  await until('last thumbnail', () => js('document.querySelector(".pdf-thumbs button:last-child")?.textContent==="400"'));
  assert.ok(await js('document.querySelectorAll(".pdf-thumbs button").length < 25'));
  await click('.pdf-thumbs button:last-child');
  await until('last page rendered', () => js('document.querySelector(".pdf-paper[aria-busy=false] canvas")?.getAttribute("aria-label")==="Page 400 of 400"'));
  console.log('PASS 400 page thumbnail window');
  await click('.panel-pdf .panel-header button');
  await wait(500);
}

(async () => {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'sapifortis-large-pdf-'));
  try { await run(dir); }
  finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 4 }); }
  console.log('PASS PDF size and range checks');
  app.exit(0);
})().catch(async error => {
  console.error(error);
  const shell = webContents.getAllWebContents().find(c => c.getURL() === 'sapifortis://app/index.html');
  console.error(await shell?.executeJavaScript('document.querySelector(".panel-pdf")?.innerText.slice(-500)'));
  app.exit(1);
});
