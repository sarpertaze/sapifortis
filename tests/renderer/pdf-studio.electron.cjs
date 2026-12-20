// Run with Node after npm run build. Only native file pickers are substituted.
// The shell, isolated preload, IPC, PDF.js and output worker are real.
if (!process.versions.electron) {
  const { electron } = require('../../engine-lock.json');
  const exe = require('node:path').resolve(__dirname, '../../.cache/electron', electron, 'electron.exe');
  const result = require('node:child_process').spawnSync(exe, [__filename], { windowsHide: true, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BaseWindow, dialog, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const root = path.resolve(__dirname, '../..');
app.setAppPath(root);
process.argv.push('--temporary-profile', '--hidden-test-window', '--offscreen-shell', '--locale=en-US');
const work = path.join(root, 'evidence/local/pdf-studio');
const limit = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 110000);
let shell;
require(path.join(process.env.SAPIFORTIS_TEST_ASAR || root, 'dist/main.cjs'));

async function fixture(file, labels) {
  const pdf = await PDFDocument.create();
  const face = await pdf.embedFont(StandardFonts.HelveticaBold);
  labels.forEach((label, i) => {
    const page = pdf.addPage([490, 520]);
    page.setCropBox(15, 10, 460, 495);
    page.drawRectangle({ x: 15, y: 435, width: 460, height: 70, color: rgb(.06,.18,.26) });
    page.drawText(label, { x: 44, y: 455, size: 22, font: face, color: rgb(1,1,1) });
    page.drawText('LOCAL REVIEW   /   0' + (i + 1), { x: 45, y: 482, size: 8, font: face, color: rgb(.42,.83,.82) });
    page.drawText('Progress for this quarter', { x: 44, y: 390, size: 16, font: face });
    page.drawText('Items marked in blue are ready to review.', { x: 44, y: 366, size: 13 });
    page.drawText('North', { x: 44, y: 310, size: 12 });
    page.drawText('South', { x: 44, y: 276, size: 12 });
    page.drawRectangle({ x: 102, y: 306, width: 240, height: 15, color: rgb(.10,.53,.53) });
    page.drawRectangle({ x: 102, y: 272, width: 185, height: 15, color: rgb(.16,.36,.60) });
  });
  const data = await pdf.save();
  await fs.writeFile(file, data, { flag: 'wx' });
  return data;
}

async function run() {
  await fs.mkdir(work, { recursive: true });
  const dir = await fs.mkdtemp(path.join(work, 'case-'));
  const first = path.join(dir, 'source.pdf');
  const other = path.join(dir, 'insert.pdf');
  const source = await fixture(first, ['Project update', 'Next steps']);
  await fixture(other, ['Appendix']);
  const picks = [first, other];
  const saved = ['marked.pdf', 'combined.pdf', 'extract.pdf'].map(name => path.join(dir, name));
  let save = 0;
  dialog.showOpenDialog = async options => {
    assert.equal(options.title, 'Open a PDF');
    return { canceled: false, filePaths: [picks.shift()] };
  };
  dialog.showSaveDialog = async options => {
    assert.equal(options.title, 'Save a copy');
    return { canceled: false, filePath: saved[save++] };
  };
  const until = async (label, check) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const value = await check();
      if (value) return value;
      await wait(70);
    }
    throw Error('Timed out: ' + label);
  };
  await until('trusted shell', () => shell = webContents.getAllWebContents().find(c => c.getURL() === 'sapifortis://app/index.html'));
  shell.on('console-message', e => { if (e.level === 'error') console.error(e.message.slice(0,300)); });
  const win = BaseWindow.getAllWindows()[0];
  assert.equal(win.isVisible(), false);
  win.setContentSize(1200, 850);
  const runJS = code => shell.executeJavaScript(code, true);
  const click = async selector => {
    await until(selector, () => runJS(`(() => {
      const b=document.querySelector('${selector}'); if(!b || b.matches(':disabled'))return false;
      b.click();return true;
    })()`));
    await wait(90);
  };
  const action = name => click('[data-action="' + name + '"]');
  const ready = () => until('PDF page rendered', () => runJS('!!document.querySelector(".pdf-paper[aria-busy=false] .pdf-art")'));
  const shot = async name => {
    await wait(200);
    const image = await shell.capturePage();
    assert.ok(!image.isEmpty());
    await fs.writeFile(path.join(dir, name + '.png'), image.toPNG());
  };
  const count = () => runJS('document.querySelectorAll(".pdf-paper [data-mark]").length');
  const drag = async coords => {
    const r = await runJS('document.querySelector(".pdf-paper .pdf-art").getBoundingClientRect().toJSON()');
    for (let i=0;i<coords.length;i++) {
      const [x,y] = coords[i];
      const type = !i ? 'mouseDown' : i===coords.length-1 ? 'mouseUp' : 'mouseMove';
      shell.sendInputEvent({ type, x: Math.round(r.x+x), y: Math.round(r.y+y), button: 'left', clickCount: 1,
        modifiers: type === 'mouseUp' ? [] : ['leftButtonDown'] });
      await wait(55);
    }
    await wait(100);
  };
  const verifySave = async idx => {
    await until('save', async () => {
      const error = await runJS('document.querySelector(".pdf-studio .error")?.textContent');
      if (error) throw Error(error);
      return save === idx+1 && await runJS('document.querySelector(".pdf-studio").getAttribute("aria-busy")==="false"');
    });
    return PDFDocument.load(await fs.readFile(saved[idx]));
  };
  const locale = process.env.SAPIFORTIS_PDF_TEST_LOCALE || 'tr';
  assert.ok(['en-US', 'tr', 'sv'].includes(locale));
  await click('.onboarding [lang="' + locale + '"]');
  await click('.onboarding .primary');
  await until('boot', () => runJS('!!document.querySelector(".nav-row button[aria-haspopup=menu]") && !document.querySelector(".onboarding")'));
  await click('.nav-row button[aria-haspopup=menu]');
  await until('menu', () => runJS(`(() => {const b=[...document.querySelectorAll('[role=menuitem]')].find(b=>['PDF Studio','PDF Stüdyosu','PDF-studio'].includes(b.textContent.trim()));b?.click();return !!b})()`));
  await click('.pdf-start button');
  await ready();
  assert.equal(await count(), 0);
  await click('.pdf-file button[aria-pressed]:not([data-action])');
  await click('.pdf-local > .form-row button:first-child');
  await until('multi-page Local AI draft', () => runJS(`(() => {
    const draft = document.querySelector('.pdf-local textarea')?.value;
    return draft?.includes('Project update') && draft.includes('Next steps');
  })()`));
  assert.equal(await runJS('!!document.querySelector(".pdf-local .local-log")'), false);
  await click('.pdf-file button[aria-pressed=true]:not([data-action])');
  await ready();
  await action('highlight'); await drag([[26,99],[226,120]]);
  await action('box'); await drag([[80,216],[282,239]]);
  await action('arrow'); await drag([[392,189],[292,225]]);
  await action('ink'); await drag([[33,304],[56,324],[90,280],[112,304]]);
  assert.equal(await count(),4);
  await action('undo'); assert.equal(await count(),3);
  await action('redo'); assert.equal(await count(),4);
  await action('text');
  await runJS(`(() => {
    const input=document.querySelector('.pdf-style input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'İstanbul • Ölçüm ğışç ÅÄÖ');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await drag([[40,370],[40,370]]);
  assert.equal(await count(),5);
  await drag([[59,365],[69,355],[79,345]]);
  assert.equal(await runJS('document.querySelector(".pdf-paper text").getAttribute("x")'), '60');
  await click('.pdf-style .pdf-swatch:nth-of-type(3)');
  assert.equal(await runJS('document.querySelector(".pdf-paper text").getAttribute("fill")'), '#da3549');
  await click('.pdf-toolbar [data-action="delete"]');
  assert.equal(await count(),4);
  await action('undo'); await action('undo');
  assert.equal(await count(),5);
  assert.equal(await runJS('document.querySelector(".pdf-paper text").getAttribute("fill")'), '#2159ce');
  await action('select');
  await click('.panel-pdf .panel-header button');
  await click('dialog.app-confirm[open] button[data-action="cancel"]');
  assert.equal(await count(),5);
  let prompt;
  app.once('browser-window-created', (_event,child) => {
    child.show = () => { prompt = child; };
  });
  win.close();
  await until('PDF close prompt', () => prompt);
  assert.equal(prompt.getParentWindow(),win);
  assert.ok(prompt.webContents.getURL().startsWith('https://app-dialog.invalid/'));
  assert.match(await prompt.webContents.executeJavaScript('document.body.innerText'), /PDF/);
  assert.ok(await prompt.webContents.executeJavaScript('document.querySelector("footer button").classList.contains("primary")'));
  await prompt.webContents.executeJavaScript('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))').catch(error => {
    if (!prompt.isDestroyed()) throw error;
  });
  await until('PDF close cancelled', () => prompt.isDestroyed());
  assert.ok(!win.isDestroyed());
  assert.equal(await count(),5);
  await shot('editor');
  const saveDialog = dialog.showSaveDialog;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: first });
  await action('save');
  await until('protect original', () => runJS('!!document.querySelector(".pdf-studio .error") && !!document.querySelector(".pdf-dirty")'));
  assert.deepEqual(await fs.readFile(first),Buffer.from(source));
  dialog.showSaveDialog = saveDialog;
  await action('save');
  assert.equal((await verifySave(0)).getPageCount(),2);
  assert.deepEqual(await fs.readFile(first),Buffer.from(source));
  assert.equal(await runJS('!!document.querySelector(".pdf-dirty")'),false);
  await runJS('window.print=()=>{ window.printRequested=!!document.querySelector(".print-current-pdf"); }; void 0');
  await action('print');
  await until('print command', () => runJS('window.printRequested && !document.querySelector(".print-current-pdf")'));
  // Hold the same print layout while Chromium asynchronously captures its A4 output.
  await runJS('document.querySelector(".pdf-studio").classList.add("print-current-pdf"); void 0');
  const print = await shell.printToPDF({ printBackground: true, pageSize: 'A4' });
  await fs.writeFile(path.join(dir, 'print.pdf'), print, { flag: 'wx' });
  assert.equal((await PDFDocument.load(print)).getPageCount(), 1);
  await runJS('document.querySelector(".pdf-studio").classList.remove("print-current-pdf"); void 0');
  await action('rotate'); await ready();
  await action('merge'); await until('insert', () => runJS('document.querySelectorAll(".pdf-thumbs button").length===3'));
  await action('up');
  await click('.pdf-bottom [data-action="delete"]');
  await until('remove', () => runJS('document.querySelectorAll(".pdf-thumbs button").length===2'));
  await action('undo');
  await action('save');
  await click('dialog.app-confirm[open] button[data-action="accept"]');
  const result = await verifySave(1);
  assert.equal(result.getPageCount(),3);
  assert.equal(result.getPage(1).getRotation().angle,90);
  await action('next'); await ready();
  await action('export');
  await click('dialog.app-confirm[open] button[data-action="accept"]');
  assert.equal((await verifySave(2)).getPageCount(),1);
  shell.sendInputEvent({type:'keyDown',keyCode:'F',modifiers:['control']});
  shell.sendInputEvent({type:'keyUp',keyCode:'F'});
  await until('text', () => runJS('document.querySelector(".pdf-find pre")?.textContent.includes("İstanbul")'));
  await shot('rotated');
  await action('find');
  await action('plus'); await ready();
  await action('minus'); await ready();
  win.setContentSize(850,650);
  await wait(300);
  await shot('compact');
  assert.equal(await runJS('document.querySelector(".pdf-studio").scrollWidth<=document.querySelector(".pdf-studio").clientWidth+1'), true);
  picks.push(saved[0]);
  await click('.pdf-file [data-action=folder]');
  await until('reopen', () => runJS('document.querySelector(".pdf-file strong")?.textContent==="marked.pdf"'));
  await ready();
  assert.equal(await count(),0);
  await action('find');
  await until('saved text', () => runJS('document.querySelector(".pdf-find pre")?.textContent.includes("İstanbul")'));
  await shot('reopened');
  const form = await PDFDocument.create();
  form.getForm().createTextField('city').addToPage(form.addPage());
  const formFile = path.join(dir, 'form.pdf');
  await fs.writeFile(formFile, await form.save(), { flag: 'wx' });
  picks.push(formFile);
  await click('.pdf-file [data-action=folder]');
  await until('form', () => runJS('document.querySelector(".pdf-file strong")?.textContent==="form.pdf"'));
  await ready();
  assert.equal(await runJS('document.querySelector(".pdf-bottom [data-action=merge]").matches(":disabled")'),true);
  assert.equal(await runJS('document.querySelector(".pdf-toolbar [data-action=text]").matches(":disabled")'),false);
  await shot('form');
  console.log('PASS PDF Studio',dir);
}

run().then(() => { clearTimeout(limit); app.quit(); }, async err => {
  console.error(err);
  if (shell && !shell.isDestroyed()) {
    console.error(await shell.executeJavaScript('JSON.stringify([...document.querySelectorAll(".pdf-paper,.pdf-paper canvas")].map(e=>[e.outerHTML.slice(0,135), e.getBoundingClientRect()]))').catch(()=>''));
    console.error(await shell.executeJavaScript('document.body.innerText.slice(-600)').catch(()=>''));
    const image = await shell.capturePage().catch(()=>null);
    if (image && !image.isEmpty()) await fs.writeFile(path.join(work, 'failure.png'), image.toPNG());
  }
  app.exit(1);
});
