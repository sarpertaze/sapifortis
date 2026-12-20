import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertsHiddenPackage, CdpConnection } from '../../benchmarks/browser.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const requestedExecutable = process.argv.find((arg) => arg.startsWith('--exe='))?.slice(6);
if (!requestedExecutable) throw new Error('Pass --exe=<path to the packaged Sapifortis.exe>.');
const executable = await realpath(requestedExecutable);
assert.equal(path.basename(executable).toLowerCase(), 'sapifortis.exe');
await assertsHiddenPackage(executable);
const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
const lock = JSON.parse(await readFile(path.join(repository, 'engine-lock.json'), 'utf8'));
const evidenceDir = path.resolve(process.argv.find(arg => arg.startsWith('--evidence='))?.slice(11) ||
  path.join(repository, 'evidence', 'local', 'packaged-common-functions'));
await mkdir(evidenceDir, { recursive: true });

async function fingerprint(file) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { file, bytes, sha256: hash.digest('hex') };
}

const [exe, asar] = await Promise.all([fingerprint(executable), fingerprint(archive)]);
const names = { '/first': 'First', '/second': 'Second', '/spare': 'Spare' };
const requests = new Map();
const site = createServer((request, response) => {
  const route = new URL(request.url, 'http://127.0.0.1').pathname;
  const name = names[route];
  if (!name) { response.writeHead(404).end(); return; }
  const count = (requests.get(route) ?? 0) + 1;
  requests.set(route, count);
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(`<!doctype html><meta charset="utf-8"><title>${name} — Sapifortis test</title>
    <meta name="citation_doi" content="10.1234/sapifortis-fixture"><meta name="citation_pmid" content="12345678">
    <style>body { min-height: 2400px; }</style>
    <h1>${name} document</h1><p>quartz-anchor paragraph one</p><p>quartz-anchor paragraph two</p>
    <output id="request">${count}</output>`);
});
await new Promise((resolve, reject) => {
  site.once('error', reject);
  site.listen(0, '127.0.0.1', resolve);
});
const origin = `http://127.0.0.1:${site.address().port}`;
const child = spawn(executable, [
  '--temporary-profile', '--hidden-test-window', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
], { cwd: repository, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const childClosed = new Promise((resolve) => child.once('close', resolve));
const connections = new Set();
let browserSocket;
let endpoint;
let processError;
let output = '';
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    output = (output + chunk.toString()).slice(-6000);
    const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/[^\s]+)/.exec(output);
    if (match) {
      browserSocket = match[1];
      endpoint = `http://127.0.0.1:${match[2]}`;
    }
  });
}
child.once('error', (error) => { processError = error; });

async function until(label, observe, timeout = 10000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (processError) throw processError;
    if (child.exitCode !== null) throw new Error(`Browser exited during ${label} with '${child.exitCode}'.`);
    const result = await observe();
    if (result) return result;
    await delay(70);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function connect(address) {
  const connection = await CdpConnection.connect(address);
  connections.add(connection);
  return (method, params = {}) => connection.call(method, params, undefined, 5000);
}

async function evaluate(send, expression) {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  }
  return response.result.value;
}

async function targets() {
  return fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(2000) }).then((response) => response.json());
}

async function pageTarget(url) {
  return until(`Chromium target for ${url}`, async () => (await targets()).find((target) => target.url === url));
}

const checks = [];
const observedInput = [];
let runtime;
let currentCheck;
const hasExited = () => child.exitCode !== null || child.signalCode !== null || Boolean(processError);

async function check(name, operation) {
  currentCheck = name;
  const started = performance.now();
  const details = await operation();
  checks.push({ name, elapsedMs: Math.round(performance.now() - started), details });
  console.log(`PASS ${name}`);
}

try {
  await until('local DevTools endpoint', () => endpoint);
  const shell = await connect((await pageTarget('sapifortis://app/index.html')).webSocketDebuggerUrl);
  const inspect = (action) => evaluate(shell, `window.sapifortis.invoke(${JSON.stringify(action)})`);
  const ui = (expression) => evaluate(shell, expression);
  const when = (label, expression) => until(label, () => ui(expression));
  const state = () => inspect('browser.state');
  await when('trusted shell preload and first-run onboarding', 'window.sapifortis && Boolean(document.querySelector(".onboarding"))');
  runtime = await inspect('runtime.info');
  assert.deepEqual(
    [runtime.versions.electron, runtime.versions.chrome, runtime.versions.node, runtime.arch, runtime.platform],
    [lock.electron, lock.chrome, lock.node, lock.arch, lock.platform],
  );

  async function click(selector, text = null) {
    await when(`control ${text ?? selector}`, `(() => {
      const controls = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const text = ${JSON.stringify(text)};
      const control = controls.find(item => {
        if (text === null) return true;
        const label = item.cloneNode(true);
        label.querySelectorAll("kbd").forEach(hint => hint.remove());
        return label.textContent.trim() === text;
      });
      if (!(control instanceof HTMLElement) || control.matches(":disabled") || control.closest("[inert]")) return false;
      control.click();
      return true;
    })()`);
  }

  async function fill(selector, value) {
    await when(`input ${selector}`, `(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!(input instanceof HTMLInputElement) || input.disabled) return false;
      input.focus();
      return true;
    })()`);
    await delay(75);
    await ui(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    })()`);
  }

  async function key(key, code, windowsVirtualKeyCode, modifiers = 0) {
    const fields = { key, code, windowsVirtualKeyCode, modifiers };
    await shell('Input.dispatchKeyEvent', { type: 'keyDown', ...fields, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await shell('Input.dispatchKeyEvent', { type: 'keyUp', ...fields });
  }

  async function menu(label) {
    await click('.nav-row button[aria-label="Browser menu"]');
    if (label) await click('.browser-menu button[role="menuitem"]', label);
  }

  async function goTo(route) {
    const url = `${origin}${route}`;
    await fill('.omnibox input', url);
    await ui('window.__sapifortisTestKey = undefined; document.querySelector(".omnibox input").addEventListener("keydown", event => { if (event.key === "Enter") window.__sapifortisTestKey = event.isTrusted; }, { once: true });');
    await key('Enter', 'Enter', 13);
    await delay(250);
    let mode = 'CDP key';
    if ((await state()).url !== url) {
      await ui('document.querySelector(".omnibox").requestSubmit()');
      mode = 'DOM form submission';
    }
    await until(`address bar navigation to ${route}`, async () => (await state()).url === url);
    observedInput.push({ action: `address bar ${route}`, mode, trustedEnter: (await ui('window.__sapifortisTestKey')) === true });
    return url;
  }

  const pageConnections = new Map();
  async function pageFor(url, heading) {
    const target = await pageTarget(url);
    if (!pageConnections.has(target.id)) pageConnections.set(target.id, await connect(target.webSocketDebuggerUrl));
    const page = pageConnections.get(target.id);
    await until(`remote document: ${heading}`, async () => {
      try { return await evaluate(page, `document.querySelector("h1")?.textContent === ${JSON.stringify(heading)}`); }
      catch { return false; }
    });
    return page;
  }

  let first;
  let second;
  await check('Hidden packaged runtime and first-run controls', async () => {
    assert.equal((await state()).windowVisible, false);
    assert.equal((await inspect('prefs.read')).locale, null);
    await click('.onboard-choices button[lang="en-US"]');
    await click('.onboarding button.primary');
    await when('Terminal Home after onboarding', 'document.documentElement.lang === "en-US" && Boolean(document.querySelector(".hero"))');
    return { windowVisible: false, locale: (await inspect('prefs.read')).locale };
  });

  await check('Profile archive password and manual transfer controls', async () => {
    await click('.profile-toolbar');
    await when('five direct actions', 'document.querySelectorAll(".profiles-quick [data-profile-action]").length===5');
    assert.deepEqual(await ui('[...document.querySelectorAll(".profiles-quick [data-profile-action]")].map(b=>b.dataset.profileAction)'),['create','update','delete','upload','download']);
    assert.equal(await ui('!!document.querySelector(".cloud-sync,.local-versions,.profile-backup select")'),false);
    const driveWeb='.profiles-quick .drive-methods [data-drive-web]';
    assert.equal(await ui(`document.querySelector('${driveWeb}').disabled`),true);
    await click('.profiles-quick .profile-backup button','Create profile file');
    const scope='.profiles-quick .profile-backup ';
    const inputs=scope+'input[type=password]';
    await when('two password inputs', 'document.querySelectorAll(".profiles-quick .profile-backup input[type=password]").length===2');
    for(const [n,value,valid] of [[7,'ABC123!',false],[8,'abcdefg!',true],[8,'abcdefg\u{1f31f}',false],[38,'A'.repeat(36)+'!?',true],[39,'B'.repeat(38)+'!',false]]){
      await ui(`[...document.querySelectorAll('${inputs}')].forEach(input=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })`);
      await delay(80);
      assert.equal(await ui(`!document.querySelector('${scope}form button.primary').disabled`),valid,String(n));
    }
    await ui(`[...document.querySelectorAll('${inputs}')].forEach(input=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Fixture!123');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })`);
    await click(scope+'form label:last-child input[type=checkbox]');
    await click(scope+'form button.primary');
    await when('local file created', 'document.querySelector(".profiles-quick .profile-backup [role=status]")?.textContent.includes("Profile file created")');
    assert.equal(await ui(`document.querySelector('${driveWeb}').disabled`),false);
    assert.match(await ui(`document.querySelector('${driveWeb}').title`),/Drag it into Drive/);
    await click(scope+'[data-profile-action=update]');
    await when('saved without password dialog', 'document.querySelector(".profiles-quick .profile-backup [role=status]")?.textContent.includes("Local file updated")');
    await click(scope+'[data-profile-action=delete]');
    await click(scope+'form button','Cancel');
    await click(scope+'[data-profile-action=delete]');
    await click(scope+'form .remove-file');
    await when('confirmed removal', 'document.querySelector(".profiles-quick .profile-backup [role=status]")?.textContent.includes("Local file deleted")');
    assert.equal(await ui(`document.querySelector('${driveWeb}').disabled`),true);
    assert.equal(await ui(`document.querySelector('${scope}.file-actions').scrollWidth<=document.querySelector('${scope}.file-actions').clientWidth+2`),true);
    await click('.profile-toolbar');
    return {passwordLimits:[8,38],emojiAccepted:false,manualOnly:true};
  });

  await check('Bilgeulak and Local AI remain separate, without loading models', async () => {
    assert.equal(await ui('document.querySelectorAll(".home-modes button").length'), 4);
    await click('.home-modes button', 'Sapifortis Bilgeulak');
    await when('Bilgeulak command UI', '!!document.querySelector(".bilge-panel")');
    await click('.home-modes button', 'Local AI');
    await when('local model picker', '!!document.querySelector(".local-ai-picker") && !document.querySelector(".bilge-panel")');
    const ids = await ui('[...document.querySelectorAll(".local-ai-picker option:disabled")].map(o => o.value)');
    const expected = ['light', 'medium', 'pro', 'pro-q6', 'ultra'];
    assert.deepEqual(ids, expected);
    await click('.local-ai .ai-toolbar button');
    await when('model cards', 'document.querySelectorAll(".local-models [data-model-id]").length === 6');
    const models = await inspect('ai.models');
    assert.equal(models.models.some(model => model.installed), false);
    assert.equal(await ui('!!document.querySelector(".local-models [data-model-id=medium-projector]")'), true);
    await click('.panel-local-models .panel-header button');
    await click('.home-modes button', 'Terminal OS');
    return { ids, modelLoaded: false, promptSent: false };
  });

  await check('Address bar, Back, Forward and Reload controls', async () => {
    first = await goTo('/first');
    const firstPage = await pageFor(first, 'First document');
    assert.equal(await evaluate(firstPage, 'typeof window.sapifortis'), 'undefined');
    second = await goTo('/second');
    const secondPage = await pageFor(second, 'Second document');
    await click('.nav-row button[aria-label="Back"]');
    await until('Back to first with forward entry', async () => {
      const current = await state();
      return current.url === first && current.canForward;
    });
    await pageFor(first, 'First document');
    await click('.nav-row button[aria-label="Forward"]');
    await until('Forward to second', async () => (await state()).url === second);
    await pageFor(second, 'Second document');
    const before = Number(await evaluate(secondPage, 'document.querySelector("#request").textContent'));
    await click('.nav-row button[aria-label="Reload"]');
    const after = await until('fresh document after toolbar reload', async () => {
      try {
        const count = Number(await evaluate(secondPage, 'document.querySelector("#request")?.textContent'));
        return count > before ? count : false;
      } catch { return false; }
    });
    return { orderedDocuments: ['First', 'Second', 'First', 'Second'], reloadRequestBefore: before, reloadRequestAfter: after };
  });

  await check('Local AI side panel prepares an editable page draft without sending it', async () => {
    await click('.dock-toggle');
    await click('.dock-tools button[data-tool="local-ai"]');
    await click('.dock-content button', 'Ask about page');
    await when('page text in local draft', 'document.querySelector(".dock-content .local-ai textarea")?.value.includes("quartz-anchor")');
    assert.equal(await ui('!!document.querySelector(".dock-content .local-log")'), false);
    await click('.dock-toggle');
    await when('closed dock', '!document.querySelector(".tools-dock")');
    return { userInitiated: true, promptSent: false };
  });

  await check('Browser menu overlays the visible website without resizing or resetting it', async () => {
    const page = await pageFor(second, 'Second document');
    const readPage = () => evaluate(page, `({
      width: innerWidth, height: innerHeight, scroll: scrollY,
      request: document.querySelector("#request").textContent,
    })`);
    await until('active website view visible', async () => {
      const current = await state();
      return current.pageVisible && !current.chromeOverlay;
    });
    await evaluate(page, 'scrollTo(0, 180)');
    const before = await readPage();
    assert.equal(before.scroll, 180);
    await menu();
    await until('native overlay above the visible website', async () => {
      const current = await state();
      return current.pageVisible && current.chromeOverlay && current.windowVisible === false;
    });
    assert.equal(await ui('getComputedStyle(document.body).backgroundColor'), 'rgba(0, 0, 0, 0)');
    assert.deepEqual(await readPage(), before);
    await key('Escape', 'Escape', 27);
    await until('website regains the foreground inside the hidden native window', async () => {
      const current = await state();
      return current.pageVisible && !current.chromeOverlay;
    });
    assert.equal(await ui('Boolean(document.querySelector(".browser-menu"))'), false);
    assert.deepEqual(await readPage(), before);
    return { pageVisibleWithMenu: true, shellLayerWithMenu: true, preserved: before };
  });

  await check('Open, switch, close and reopen a tab from shell controls', async () => {
    await click('.tab-band button[aria-label="New tab"]');
    await until('second tab', async () => (await state()).tabs.length === 2);
    const spare = await goTo('/spare');
    await pageFor(spare, 'Spare document');
    await click('.tab-select', 'Second — Sapifortis test');
    await until('previous tab selected', async () => (await state()).url === second);
    await click('.tab-select', 'Spare — Sapifortis test');
    await until('new tab selected', async () => (await state()).url === spare);
    await click('.tab[data-selected="true"] .tab-close');
    await until('new tab closed', async () => (await state()).tabs.length === 1);
    await menu('Reopen closed tab');
    await until('new tab restored', async () => {
      const current = await state();
      return current.tabs.length === 2 && current.url === spare;
    });
    await pageFor(spare, 'Spare document');
    await click('.tab-select', 'Second — Sapifortis test');
    await until('second document selected again', async () => (await state()).url === second);
    return { switchedTo: ['Second', 'Spare'], restored: 'Spare' };
  });

  await check('Find in page counts and moves between actual document matches', async () => {
    await menu('Find in page');
    await fill('.find-bar input', 'quartz-anchor');
    await when('two Chromium Find matches', 'document.querySelector(".find-bar output")?.textContent === "1 / 2"');
    await click('.find-bar button[aria-label="Next match"]');
    await when('Find moved to second match', 'document.querySelector(".find-bar output")?.textContent === "2 / 2"');
    await click('.find-bar button[aria-label="Previous match"]');
    await when('Find moved back to first match', 'document.querySelector(".find-bar output")?.textContent === "1 / 2"');
    await fill('.find-bar input', 'no-fixture-match');
    await when('Find reports zero matches', 'document.querySelector(".find-bar output")?.textContent === "0 / 0"');
    await click('.find-bar button[aria-label="Close"]');
    await when('Find bar closed', '!document.querySelector(".find-bar")');
    return { sequence: ['1 / 2', '2 / 2', '1 / 2', '0 / 0'] };
  });

  await check('Zoom controls change the actual page scale and restore it', async () => {
    const page = await pageFor(second, 'Second document');
    const baseline = await evaluate(page, 'window.devicePixelRatio');
    await menu();
    await click('.menu-zoom button[aria-label="Zoom in"]');
    await until('110% native page zoom', async () => (await state()).zoom === 110);
    await until('address bar reflects menu zoom', () => ui(`document.querySelector('.address-zoom button:nth-child(2)')?.textContent === '110%'`));
    const enlarged = await until('larger Chromium device ratio', async () => {
      const ratio = await evaluate(page, 'window.devicePixelRatio');
      return ratio > baseline ? ratio : false;
    });
    assert.ok(Math.abs(enlarged / baseline - 1.1) < 0.02);
    await menu();
    await click('.menu-zoom button[aria-label="Zoom out"]');
    await until('100% after zoom out', async () => (await state()).zoom === 100);
    await menu();
    await click('.menu-zoom button[aria-label="Zoom out"]');
    await until('90% native page zoom', async () => (await state()).zoom === 90);
    const reduced = await until('smaller Chromium device ratio', async () => {
      const ratio = await evaluate(page, 'window.devicePixelRatio');
      return ratio < baseline ? ratio : false;
    });
    await menu();
    await click('.menu-zoom button[aria-label="Reset zoom"]');
    await until('100% after zoom reset', async () => (await state()).zoom === 100);
    await until('Chromium device ratio restored', async () => Math.abs(await evaluate(page, 'window.devicePixelRatio') - baseline) < 0.001);
    await click('.address-zoom button[aria-label="Zoom in"]');
    await until('address zoom in', async () => (await state()).zoom === 110);
    await click('.address-zoom button[aria-label="Zoom out"]');
    await until('address zoom out', async () => (await state()).zoom === 100);
    await click('.address-zoom button[aria-label="Zoom out"]');
    await until('address zoom below default', async () => (await state()).zoom === 90);
    await click('.address-zoom button[aria-label="Reset zoom"]');
    await until('address zoom reset', async () => (await state()).zoom === 100);
    return { addressBar: true, reportedZoomPercents: [100, 110, 100, 90, 100], devicePixelRatios: [baseline, enlarged, reduced, baseline] };
  });

  await check('History panel searches visits and opens the selected document', async () => {
    await menu('History');
    await when('regular fixture visits shown', 'document.querySelectorAll(".history-quick .history-title").length >= 3');
    await fill('.history-quick input[type=search]', 'First');
    await when('History filters to one matching visit', 'document.querySelectorAll(".history-quick .history-title").length === 1');
    await click('.history-open-full');
    await when('History retains the quick filter in full view', 'document.querySelector(".history-full input[type=search]")?.value === "First" && document.querySelectorAll(".history-full .history-title").length === 1');
    await click('.history-full .history-title', 'First — Sapifortis test');
    await until('History opens the actual first document', async () => (await state()).url === first);
    await pageFor(first, 'First document');
    return { initialVisits: (await inspect('library.history')).length, filteredDocument: 'First' };
  });

  await check('Bookmarks toolbar and panel add, open and remove a fixture bookmark', async () => {
    await click('.nav-row button[aria-label="Bookmark this page"]');
    await until('bookmark added to disposable profile', async () => {
      const rows = await inspect('library.bookmarks');
      return rows.some((row) => row.url === first);
    });
    await menu('Bookmarks');
    await fill('.panel-bookmarks input', 'First');
    const before = await state();
    await click('.panel-bookmarks .library-title', 'First — Sapifortis test');
    const opened = await until('bookmark loaded in a distinct browser tab', async () => {
      const current = await state();
      return current.url === first && current.activeId !== before.activeId && current.tabs.length === before.tabs.length + 1
        ? current : false;
    });
    await pageFor(first, 'First document');
    await menu('Bookmarks');
    await when('bookmark row returned', 'Boolean(document.querySelector(".panel-bookmarks .item-row"))');
    await click('.panel-bookmarks .item-row button', 'Remove');
    await until('bookmark removed from disposable profile', async () => (await inspect('library.bookmarks')).length === 0);
    return { document: 'First', tabsBeforeOpen: before.tabs.length, tabsAfterOpen: opened.tabs.length, remainingBookmarks: 0 };
  });

  async function command(query, panel) {
    await key('k', 'KeyK', 75, 2);
    await fill('.command-query input', query);
    await when('one matching browser command', 'document.querySelectorAll(".command-result[data-scope=commands]").length === 1');
    await key('Enter', 'Enter', 13);
    await when('opened ' + panel, `!!document.querySelector(".panel-${panel}")`);
  }

  await check('Ctrl+K opens research and creates a citation for the active article', async () => {
    await command('PMID', 'research');
    await click('.research-workspace .rw-card[data-active=true] button', 'Save source');
    await click('.research-workspace button', 'Create bibliography');
    const citation = await when('generated reference', 'document.querySelector(".research-workspace textarea[readonly]")?.value');
    assert.ok(citation.includes('10.1234/sapifortis-fixture') && citation.includes('12345678') && citation.includes(first));
    await key('Escape', 'Escape', 27);
    return { doi: true, pmid: true };
  });

  await check('Nine dock tools preserve the foreground page and narrow its viewport', async () => {
    const before = await state();
    const width = await ui('document.querySelector(".page-anchor").getBoundingClientRect().width');
    await click('.dock-toggle');
    await when('dock visible', 'document.querySelectorAll(".dock-tools button").length === 9');
    const tools = await ui('Array.from(document.querySelectorAll(".dock-tools button"), el => el.dataset.tool)');
    assert.deepEqual(tools, ['bookmarks', 'history', 'downloads', 'notes', 'translation', 'ai', 'local-ai', 'sources', 'tabs']);
    for (const id of tools) {
      await click('.dock-tools button[data-tool=' + id + ']');
      await when('active dock tool ' + id, `document.querySelector("#tools-dock")?.dataset.tool === "${id}"`);
    }
    assert.ok(await ui('document.querySelector(".page-anchor").getBoundingClientRect().width') < width);
    const after = await state();
    assert.equal(after.activeId, before.activeId);
    assert.ok(after.pageVisible);
    await click('.dock-toggle');
    await when('dock closed', '!document.querySelector("#tools-dock")');
    return { tools };
  });

  await check('Automatic management reports renderer memory and site exceptions', async () => {
    await command('Performance', 'resources');
    await click('.tab-memory-list input[type=checkbox]');
    const result = await until('site kept active', async () => {
      const report = await inspect('browser.performance');
      return report.keptSites.includes('127.0.0.1') && report.tabs.some(row => row.workingSetKiB > 0) && report;
    });
    assert.ok(result.tabs.some(row => row.state === 'active'));
    await when('exception reflected in the UI', 'document.querySelector(".tab-memory-list input")?.checked');
    await click('.tab-memory-list input[type=checkbox]');
    await until('exception removed', async () => !(await inspect('browser.performance')).keptSites.length);
    await key('Escape', 'Escape', 27);
    return { tabs: result.tabs.length };
  });

  await check('Named session restores only checked tabs', async () => {
    const count = (await state()).tabs.length;
    assert.ok(count > 1);
    await command('Session recovery', 'recovery');
    await fill('.recovery-save input', 'Reading list');
    await click('.recovery-save button', 'Save session');
    await when('session contains several tabs', 'document.querySelectorAll(".recovery-urls input").length > 1');
    await click('.recovery-pages .check input');
    await when('deselect all', 'document.querySelectorAll(".recovery-urls input:checked").length === 0');
    await click('.recovery-urls input');
    await click('.recovery-pages button.primary', 'Restore selected tabs');
    await until('one restored tab', async () => (await state()).tabs.length === count + 1);
    return { initialCount: count, selected: 1 };
  });

  assert.equal((await state()).windowVisible, false);
} catch (error) {
  output = `${output}\nFailed ${currentCheck ?? 'startup'}: ${error.stack}`;
  process.exitCode = 1;
} finally {
  if (!hasExited() && browserSocket) {
    const browser = await connect(browserSocket).catch(() => undefined);
    if (browser) await Promise.race([browser('Browser.close').catch(() => {}), delay(1000)]);
  }
  for (const connection of connections) connection.close();
  if (!hasExited()) await Promise.race([childClosed, delay(1800)]);
  if (!hasExited()) {
    child.kill();
    await Promise.race([childClosed, delay(1000)]);
  }
  if (!hasExited()) {
    currentCheck = 'test process shutdown';
    output += '\nThe packaged test process did not report an exit.';
    process.exitCode = 1;
  }
  site.closeAllConnections();
  await new Promise((resolve) => site.close(resolve));
  const result = {
    passed: !process.exitCode, headless: true, temporaryProfile: true, checkedAt: new Date().toISOString(),
    processShutdown: { observedExit: hasExited(), exitCode: child.exitCode, signal: child.signalCode },
    package: { executable: exe, applicationArchive: asar }, runtime, checks, observedInput, visitedRequests: [...requests],
    methods: 'Packaged WebContents and real loopback documents. UI controls activated by DOM dispatch, with CDP Enter for address submission when available. The bridge was used only for readback.',
    ...(process.exitCode ? { failedCheck: currentCheck ?? 'startup', output } : {}),
  };
  const report = path.join(evidenceDir, 'result.json');
  await writeFile(report, JSON.stringify(result, null, 2));
  console.log(`${checks.length} packaged browser checks passed. Report: ${report}`);
  if (process.exitCode) console.error(output);
}
