import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { electron } = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
const dir = path.join(root, 'evidence', 'local', 'renderer-headless');
await mkdir(dir, { recursive: true });
const packagedExecutable = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const processUnderTest = spawn(packagedExecutable ?? path.join(root, '.cache', 'electron', electron, 'electron.exe'),
  [...(packagedExecutable ? [] : [root]), '--temporary-profile', '--hidden-test-window', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let endpoint, browserUrl, output = '';
const sockets = [];
const results = [];
const failures = [];
const fixture = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><title>Settings layout fixture</title><h1>Visible after settings close</h1>');
});

processUnderTest.stderr.on('data', data => {
  output = (output + data.toString()).slice(-8000);
  const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/.exec(output);
  if (match) { browserUrl = match[1]; endpoint = 'http://127.0.0.1:' + match[2]; }
});

async function until(label, read) {
  const expires = Date.now() + 10000;
  while (Date.now() < expires) {
    const result = await read();
    if (result) return result;
    await wait(80);
  }
  throw Error('Timed out: ' + label);
}
async function cdp(url) {
  const ws = new WebSocket(url);
  sockets.push(ws);
  await new Promise((resolve,reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const awaited = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) awaited.get(message.id)?.(message);
  };
  let next = 1;
  return async (method, params = {}) => {
    const id = next++;
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => { awaited.delete(id); reject(Error(method + ' timed out')); }, 4000);
      awaited.set(id, message => {
        clearTimeout(timer); awaited.delete(id);
        if (message.error) reject(Error(message.error.message));
        else resolve(message.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };
}

try {
  await until('debug port', () => endpoint);
  const target = await until('trusted target', async () => (await fetch(endpoint + '/json/list').then(r => r.json())).find(t => t.url === 'sapifortis://app/index.html'));
  const send = await cdp(target.webSocketDebuggerUrl);
  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  };
  const capture = async (name) => {
    const result = await evaluate(`(() => {
      const dimensions = (selector) => document.querySelector(selector)?.getBoundingClientRect()?.toJSON() ?? null;
      return {
        locale: document.documentElement.lang, theme: document.documentElement.dataset.theme,
        direction: document.documentElement.dir, viewport: [innerWidth, innerHeight], pixelRatio: devicePixelRatio,
        shell: dimensions(".app-shell"), hero: dimensions(".hero"), widgets: dimensions(".widgets"),
        rail: dimensions(".vertical-rail"), panel: dimensions(".browser-panel,.onboarding"),
        heading: document.querySelector('[role="dialog"] h1,.hero h1')?.textContent,
        widgetLabels: Array.from(document.querySelectorAll(".widget h2"), el => el.textContent),
      };
    })()`);
    await writeFile(path.join(dir, name + '.json'), JSON.stringify(result, null, 2));
  };
  const click = async (selector, label) => {
    await until(selector, () => evaluate(`(() => {
      const label = ${JSON.stringify(label ?? null)};
      const control = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(element => label === null || element.textContent.trim() === label);
      if (!(control instanceof HTMLElement) || control.matches(":disabled")) return false;
      control.scrollIntoView({ block: "nearest" });
      control.click();
      return true;
    })()`));
  };
  const invoke = (action, payload = {}) => evaluate('window.sapifortis.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(payload) + ')');
  const selectSettings = (field, value) => evaluate(`(() => {
    const control = document.querySelector(${JSON.stringify(field)});
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  const settingsGeometry = () => evaluate(`(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const panel = document.querySelector(".panel-settings");
    return { startsBelowChrome: Math.abs(box(".chrome").bottom - box(".panel-settings").top) <= 1,
      endsAboveStatus: Math.abs(box(".status-bar").top - box(".panel-settings").bottom) <= 1,
      cardFits: box(".panel-settings .settings-card").right <= innerWidth && box(".panel-settings .settings-card").left >= 0,
      scrolls: panel.scrollHeight > panel.clientHeight };
  })()`);
  await until('native hidden test surface', () => evaluate('window.sapifortis?.invoke("browser.state").then(state => state.windowVisible === false)'));
  await until('language choices', () => evaluate('document.querySelectorAll(".onboard-choices button").length === 3'));
  await capture('01-language-onboarding');
  await click('.onboard-choices button[lang="en-US"]');
  await click('.onboarding button.primary');
  await until('Home', () => evaluate('document.querySelector(".hero h1")?.textContent === "Sapifortis"'));
  await until('Cipher Rain default', () => evaluate('!!document.querySelector(".home .scene.cipher .rain-plane")'));
  const defaults = (await invoke('prefs.read')).homeLinks;
  assert.equal(defaults.length, 4);
  assert.ok(await evaluate('document.querySelector(".home-shortcuts").getBoundingClientRect().bottom <= document.querySelector(".widgets").getBoundingClientRect().top'));
  await click('.home-shortcuts header button');
  await click('.home-shortcuts .form-row button', 'Add shortcut');
  await evaluate(`(() => {
    const rows = document.querySelectorAll(".shortcut-row");
    for (const [index, field] of rows[rows.length - 1].querySelectorAll('input').entries()) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, index ? "fixture.invalid" : "Fixture");
      field.dispatchEvent(new Event("input", {bubbles:true}));
    }
  })()`);
  await click('.shortcut-row:nth-child(5) button');
  await click('.home-shortcuts button.primary');
  await until('saved and reordered recommendation', async () => (await invoke('prefs.read')).homeLinks[3]?.url === 'https://fixture.invalid/');
  await send('Page.reload');
  await until('custom recommendation restored', () => evaluate('document.querySelector(".shortcuts button:nth-child(4)")?.textContent.trim() === "Fixture"'));
  await click('.home-shortcuts header button');
  await click('.shortcut-row:nth-child(4) button:last-child');
  await click('.home-shortcuts button.primary');
  await until('custom recommendation removed', async () => (await invoke('prefs.read')).homeLinks.length === 4);
  assert.deepEqual((await invoke('prefs.read')).homeLinks, defaults);
  results.push('Cipher Rain and editable recommendations above widgets survive reload, reorder and removal.');
  assert.equal(await evaluate('document.querySelector(".terminal-tools select")?.value'), 'google');
  assert.equal(await evaluate('document.querySelectorAll(".widgets > .widget").length'), 10);
  assert.equal(await evaluate('document.querySelector(".home-modes button[aria-pressed=true]")?.textContent'), 'Terminal OS');
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".home-modes button"),b=>b.textContent.trim())'),
    ['Terminal OS', 'Web Search', 'Sapifortis Bilgeulak', 'Local AI']);
  await click('.home-modes button', 'Sapifortis Bilgeulak');
  await until('Bilgeulak composer', () => evaluate('!!document.querySelector(".home .bilge-panel")'));
  const bilge = await invoke('bilgeulak.status');
  await click('.home-modes button', 'Local AI');
  await until('independent local model picker', () => evaluate('!!document.querySelector(".home .local-ai-picker") && !document.querySelector(".home .bilge-panel")'));
  const ids = ['light', 'medium', 'pro', 'pro-q6', 'ultra'];
  const choices = await evaluate('Array.from(document.querySelector(".home .local-ai-picker").options,o=>({id:o.value, disabled:o.disabled}))');
  assert.ok(!choices.some(o=>/nano|bilgeulak/i.test(o.id)));
  assert.deepEqual(choices.filter(o=>ids.includes(o.id)).map(o=>o.id).sort(), [...ids].sort());
  assert.ok(choices.filter(o=>ids.includes(o.id)).every(o=>o.disabled), 'Empty profiles cannot run uninstalled models');
  assert.ok(choices.some(o=>o.id==='automatic') && choices.some(o=>o.id==='hub'));
  await selectSettings('.home .local-ai-picker','hub');
  await until('catalog', () => evaluate('!!document.querySelector(".panel-local-models .local-models")'));
  assert.equal((await invoke('ai.models')).settings.enabled,false);
  assert.deepEqual(await invoke('bilgeulak.status'),bilge);
  await click('.panel-local-models .panel-header button');
  await click('.home-modes button', 'Web Search');
  await until('search composer', () => evaluate('!!document.querySelector(".home-composer.search")'));
  await click('.home-modes button', 'Terminal OS');
  await until('terminal composer restored', () => evaluate('!!document.querySelector(".home-composer.terminal")'));
  results.push('All four Home modes, five catalog options, automatic selection and isolated Bilgeulak settings passed without downloading or running a model.');
  const openWidgets = () => evaluate('document.querySelectorAll(".widget > h2 > [aria-expanded=true]").length');
  const secondGap = () => evaluate('(() => {const cards = document.querySelectorAll(".widgets > .widget"); return cards[4].getBoundingClientRect().top - cards[1].getBoundingClientRect().bottom;})()');
  await click('.widget:nth-child(2) .disclosure-toggle');
  await until('single widget collapsed', async () => await openWidgets() === 9);
  assert.ok(Math.abs((await secondGap()) - 11) <= 2);
  await click('.widget-fold-actions button', 'Collapse all');
  await until('all widgets collapsed', async () => await openWidgets() === 0);
  await click('.widget-fold-actions button', 'Expand all');
  await until('all widgets expanded', async () => await openWidgets() === 10);
  assert.ok(Math.abs((await secondGap()) - 11) <= 2);
  results.push('Widget columns closed gaps after individual and group toggle actions.');
  await evaluate('document.querySelector(".widgets").scrollIntoView({block:"start"})');
  const dragWidget = async (selector, target, dy = 0) => {
    const center = sel => evaluate('(()=>{const r=document.querySelector('+JSON.stringify(sel)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    await wait(250);
    const start = await center(selector);
    const end = await center(target);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...start});
    await until('pointer engaged widget',()=>evaluate('!!document.querySelector(".adjusting")'));
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:end.x,y:end.y+dy});
  };
  await dragWidget('.widget:first-child .widget-grip','#clock');
  await until('drag to third',()=>evaluate('document.querySelector(".widget:nth-child(3) h2").id==="calculator"'));
  await dragWidget('.widget:nth-child(3) .widget-grip','#translator');
  await until('drag back',()=>evaluate('document.querySelector(".widget:first-child h2").id==="calculator"'));
  await dragWidget('.widget:first-child .widget-resize','#translator',260);
  await until('width and height changed',()=>evaluate('!!document.querySelector(".widget:first-child.wide.fixed-height")'));
  await evaluate('document.querySelector(".widget:first-child .widget-resize").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await until('natural size restored',()=>evaluate('!document.querySelector(".widget:first-child:is(.wide,.fixed-height)")'));
  const coverage = await evaluate(`(() => {
    const home = document.querySelector('.home');
    const backdrop = home.querySelector('.scene-wrap');
    const viewport = home.getBoundingClientRect();
    return [0, .5, 1].map(fraction => {
      home.scrollTop = (home.scrollHeight - home.clientHeight) * fraction;
      const rect = backdrop.getBoundingClientRect();
      return {scroll: home.scrollTop, top: rect.top - viewport.top, bottom: rect.bottom - viewport.bottom};
    });
  })()`);
  assert.ok(coverage[2].scroll > 0);
  assert.ok(coverage.every(r => Math.abs(r.top) < 1 && Math.abs(r.bottom) < 1), JSON.stringify(coverage));
  await evaluate('document.querySelector(".home").scrollTop=0');
  results.push('Pointer drag moved a widget both ways, resized it and reset its dimensions.');
  if (process.env.SAPIFORTIS_LIVE_MARKET === '1') {
    const { checkWatchlist } = await import('./watchlist-live.mjs');
    await checkWatchlist({evaluate, click, selectSettings, until, send, invoke});
    const { checkRates } = await import('./rates-live.mjs');
    await checkRates({evaluate, click, selectSettings, until, send, invoke});
    results.push('Custom currency and metal rows persisted through reorder, reload and base change.');
    results.push('Five mixed instruments shared one card through reload, selection, duplicate and removal checks.');
  }
  await capture('02-midnight-home');
  results.push('Native trusted shell exposed three onboarding languages, Terminal OS, Google, and ten Home widgets.');

  try {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await invoke('prefs.update', { values: { wallpaperScene: 'flow' } });
    await until('hidden wallpaper suspension', () => evaluate('document.querySelectorAll(".flight-spark").length === 8 && [...document.querySelectorAll(".flight-spark")].every(el => getComputedStyle(el).animationName === "flight-trace" && getComputedStyle(el).animationPlayState === "paused")'));
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await until('reduced-motion pause', () => evaluate('document.querySelector(".matrix-wallpaper").getAnimations({ subtree: true }).length === 0'));
    results.push('Native hidden state paused all eight flight trails, and emulated reduced motion removed the CSS animation.');
  } catch (error) {
    failures.push(error.message);
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
    await invoke('prefs.update', { values: { wallpaperScene: 'cipher' } });
  }

  await evaluate(`(() => {
    const input = document.querySelector(".widget input[placeholder]");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "(12 + 6) / 3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await click('.widget .input-action button');
  await until('calculator result', () => evaluate('document.querySelector(".calculation")?.textContent === "= 6"'));
  results.push('The real calculator component computed the expected result after DOM form entry.');

  await click('.nav-row .icon-button:last-child');
  await click('.browser-menu button[role=menuitem]', 'Settings');
  await until('settings', () => evaluate('!!document.querySelector(".panel-settings")'));
  for (const shortcut of [false, true]) {
    const before = await invoke('browser.state');
    if (shortcut) {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent',
        { type, modifiers: 2, key: 't', code: 'KeyT', windowsVirtualKeyCode: 84 });
    } else {
      const point = await evaluate(`(() => {
        const el = document.querySelector('.tab-band button[aria-label="New tab"]');
        const rect = el.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        return el.contains(document.elementFromPoint(x,y)) && !el.closest('[inert]') ? { x, y } : null;
      })()`);
      assert.ok(point, 'the new-tab button must be reachable from Settings');
      for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',
        { type, button: 'left', clickCount: 1, ...point });
    }
    await until('a single new tab from settings', async () => {
      const after = await invoke('browser.state');
      return after.tabs.length === before.tabs.length + 1 && after.activeId !== before.activeId &&
        after.tabs.some(tab => tab.id === before.activeId) && await evaluate('!document.querySelector(".panel-settings")');
    });
    await invoke('browser.close', { id: (await invoke('browser.state')).activeId });
    await until('original tab restored', async () => (await invoke('browser.state')).activeId === before.activeId);
    await click('.nav-row .icon-button:last-child');
    await click('.browser-menu button[role=menuitem]', 'Settings');
    await until('settings reopened', () => evaluate('!!document.querySelector(".panel-settings")'));
  }
  results.push('Pointer click and Ctrl+T each open one tab from Settings and preserve the source tab.');
  const initialSettings = await settingsGeometry();
  assert.ok(initialSettings.startsBelowChrome && initialSettings.endsAboveStatus && initialSettings.cardFits);
  await until('central settings exposes all categories', () => evaluate(
    'document.querySelectorAll(".settings-category:not([hidden])").length === 16 && !!document.querySelector("#settings-category-local-ai") && !!document.querySelector("#settings-category-media") && !!document.querySelector("#settings-category-passwords") && !!document.querySelector("#settings-category-form-information")'));
  const searchSettings = (query) => evaluate(`(() => {
    const input = document.querySelector(".settings-catalog-search input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(query)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const openCategories = () => evaluate('document.querySelectorAll(".settings-category:not([hidden]) > h2 > [aria-expanded=true]").length');
  assert.equal(await openCategories(), 1);
  await click('.settings-fold-actions button', 'Expand all');
  await until('all settings expand', async () => await openCategories() === 16);
  assert.ok(await evaluate('document.querySelector(".browser-transfer .transfer-options").checkVisibility()'));
  await click('.settings-fold-actions button', 'Collapse all');
  await until('all settings close', async () => await openCategories() === 0);
  assert.ok(await evaluate('!document.querySelector(".browser-transfer .transfer-options").checkVisibility()'));
  await searchSettings('Microphone');
  await until('media settings searchable',()=>evaluate('document.querySelectorAll(".settings-category:not([hidden])").length===1 && !document.querySelector("#settings-category-media").parentElement.hidden'));
  assert.ok(await evaluate('document.getElementById("settings-category-media").parentElement.innerText.includes("Test devices")'));
  await searchSettings('fill saved passwords');
  await until('central settings search filters to password controls', () => evaluate(
    'document.querySelectorAll(".settings-category:not([hidden])").length === 1 && !document.getElementById("settings-category-passwords").parentElement.hidden'));
  await searchSettings('fill saved addresses');
  await until('central settings search filters to form information', () => evaluate(
    'document.querySelectorAll(".settings-category:not([hidden])").length === 1 && !document.getElementById("settings-category-form-information").parentElement.hidden'));
  await click('.settings-catalog-reset');
  await until('all categories after clearing search', () => evaluate('document.querySelectorAll(".settings-category:not([hidden])").length === 16'));
  assert.equal(await openCategories(), 0);
  await click('.settings-catalog-sidebar nav button', 'Downloads');
  await until('category navigation focuses a section', () => evaluate('document.activeElement?.parentElement?.id === "settings-category-downloads" && document.activeElement.ariaExpanded === "true"'));
  await click('.settings-catalog-reset');
  results.push('Central settings exposes 16 categories and finds password and form information settings separately.');
  await searchSettings('password CSV');
  await until('password CSV reaches profile settings and password manager', () => evaluate(`(() => {
    const central = document.querySelector('.settings-category:not([hidden]) .browser-transfer');
    const password = document.querySelector('.settings-category:not([hidden]) .credential-settings .password-transfer');
    const labels = [...(central?.querySelectorAll('button') ?? [])].map(node => node.textContent.trim());
    return password?.checkVisibility() && central?.querySelector(".transfer-options")?.checkVisibility() && !!central?.querySelector('.transfer-destination strong')?.textContent &&
      ['Import password CSV', 'Export password CSV', 'Import from Microsoft Edge', 'Import bookmark HTML', 'Export bookmarks as HTML']
        .every(label => labels.includes(label));
  })()`));
  await searchSettings('bookmark HTML');
  await until('bookmark HTML reaches profile settings and bookmark manager', () => evaluate(
    'Boolean(document.querySelector(".settings-category:not([hidden]) .browser-transfer .bookmark-transfer") && ' +
    'document.querySelectorAll(".settings-category:not([hidden]) .bookmark-transfer").length === 2)'));
  await click('.settings-catalog-reset');
  results.push('Settings exposes both browser data transfer groups, identifies the destination profile, and finds CSV and HTML actions by search.');
  await click('.settings-fold-actions button', 'Expand all');
  await until('password controls visible', () => evaluate('document.querySelector(".password-transfer button")?.checkVisibility()'));
  const credentialSection = '[aria-labelledby="settings-category-passwords"] .credential-settings';
  const addressSection = '[aria-labelledby="settings-category-form-information"] .credential-settings';
  const credentialForm = (inputs, section = credentialSection) => evaluate(`(() => {
    const form = document.querySelector(${JSON.stringify(section + ' .credential-form')});
    for (const [name, value] of Object.entries(${JSON.stringify(inputs)})) form.elements.namedItem(name).value = value;
    return form.checkValidity();
  })()`);
  await click(credentialSection + ' button', 'Add password');
  assert.ok(await credentialForm({
    origin: 'https://credential-fixture.example', username: 'visual-fixture-user',
    password: 'Synthetic renderer test value 4782',
  }));
  await click(credentialSection + ' button', 'Save login');
  await until('credential saved through Settings', () => evaluate(
    'document.querySelector(".credential-list")?.textContent.includes("visual-fixture-user") && !document.querySelector(".credential-form")'));
  const passwordList = (await invoke('credentials.list')).passwords;
  assert.equal(passwordList.length, 1);
  assert.deepEqual(Object.keys(passwordList[0]).sort(), ['id', 'origin', 'username']);
  assert.equal(await evaluate('document.querySelector(".credential-mask")?.textContent'), '\u2022'.repeat(8));
  for (const label of ['Show password', 'Copy password']) {
    assert.ok(await evaluate(`(() => {
      const button = document.querySelector('.credential-secret button[aria-label="${label}"]');
      return !!button && !button.disabled && button.getBoundingClientRect().width >= 30;
    })()`));
  }
  await click(credentialSection + ' button', 'Edit');
  await until('saved password is masked without placing its value in the editor', () => evaluate(
    'document.querySelector(".credential-form input[name=password]")?.placeholder.length === 8 && document.querySelector(".credential-form input[name=password]").value === ""'));
  assert.ok(await credentialForm({ username: 'updated-visual-fixture' }));
  await click(credentialSection + ' button', 'Save login');
  await until('credential updated without reopening its secret', () => evaluate(
    'document.querySelector(".credential-list")?.textContent.includes("updated-visual-fixture") && !document.querySelector(".credential-form")'));
  await click(addressSection + ' button', 'Add address');
  assert.ok(await credentialForm({ name: 'Test Address Fixture', email: 'visual-fixture@example.test', country: 'TR' }, addressSection));
  await click(addressSection + ' button', 'Save address');
  await until('form profile saved through Settings', () => evaluate(`(() => {
    const address = document.querySelector(${JSON.stringify(addressSection)});
    const passwords = document.querySelector(${JSON.stringify(credentialSection)});
    return address?.textContent.includes('Test Address Fixture') && !address.querySelector('.credential-form, .password-transfer') &&
      !address.textContent.includes('updated-visual-fixture') && !passwords?.textContent.includes('Test Address Fixture');
  })()`));
  const fillPasswords = credentialSection + ' .credential-preferences label:nth-of-type(2) input';
  const fillAddresses = addressSection + ' .credential-preferences input';
  await click(fillPasswords);
  await until('autofill preference enabled only by its own switch', async () => !(await invoke('credentials.list')).settings.fillPasswords);
  assert.ok((await invoke('credentials.list')).settings.fillAddresses);
  await click(fillAddresses);
  await until('address autofill preference changes independently', async () => !(await invoke('credentials.list')).settings.fillAddresses);
  assert.equal((await invoke('credentials.list')).settings.fillPasswords, false);
  await click(fillPasswords);
  await until('autofill preference restored', async () => (await invoke('credentials.list')).settings.fillPasswords);
  await click(fillAddresses);
  await until('address autofill preference restored', async () => (await invoke('credentials.list')).settings.fillAddresses);
  results.push('Central Settings saved and updated a synthetic login, listed its metadata, saved an address, and persisted independent fill preferences.');
  await selectSettings('[aria-labelledby="browser-preferences-heading"] select', 'duckduckgo');
  await until('Settings saves search provider', async () => (await invoke('prefs.read')).searchEngine === 'duckduckgo');
  await selectSettings('[aria-labelledby="browser-preferences-heading"] select', 'google');
  await selectSettings('#secure-connections-heading + .settings-fields select', 'only');
  await until('Settings applies secure connections', async () => (await invoke('browser.state')).policy === 'only');
  await selectSettings('#secure-connections-heading + .settings-fields select', 'prefer');
  await selectSettings('#settings-home-mode', 'search');
  await until('Settings saves default home mode', async () => (await invoke('prefs.read')).homeMode === 'search');
  await selectSettings('#settings-home-mode', 'terminal');
  await selectSettings('#settings-home-columns', '2');
  await until('Settings saves widget columns', async () => (await invoke('prefs.read')).homeLayout.columns === 2);
  await selectSettings('#settings-home-columns', '3');
  await until('Settings shows browser version and tools', () => evaluate(
    "document.querySelector('[aria-labelledby=browser-version-heading]')?.textContent.includes('Chromium') && !!document.querySelector('#browser-tools-heading')"));
  const wallpaper = '[aria-labelledby="wallpaper-settings"] input[type="checkbox"]';
  await click(wallpaper);
  await until('Wallpaper editor hides when disabled', async () => !(await invoke('prefs.read')).wallpaper && await evaluate('!document.querySelector(".wall-editor")'));
  await click(wallpaper);
  await until('Opacity re-enabled', () => evaluate('document.querySelector(\'.wall-editor input[type="range"]\')?.disabled === false'));
  await click('.panel-settings .settings-language');
  await until('Language Manager opened from Settings', () => evaluate('!!document.querySelector(".panel-languages")'));
  await click('.panel-header button');
  await click('.nav-row .icon-button:last-child');
  await click('.browser-menu button[role=menuitem]', 'Settings');
  results.push('Full-width settings occupies only the content row. Search, HTTPS, wallpaper and the Language Manager route use the real controls.');
  await click('.settings-fold-actions button', 'Expand all');
  await click('[data-choice=nordic]');
  await until('Nordic theme', () => evaluate('document.documentElement.dataset.theme === "nordic"'));
  await capture('03-nordic-settings');
  for (const [theme, file] of [['matrix', '04-matrix-settings'], ['silicon', '05-silicon-settings']]) {
    await click('[data-choice=' + theme + ']');
    await until(theme, () => evaluate('document.documentElement.dataset.theme === ' + JSON.stringify(theme)));
    await capture(file);
  }
  await click('[data-choice=adaptive]');
  try {
    await until('Adaptive System choice', () => evaluate('document.documentElement.dataset.theme === "adaptive"'));
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".app-shell")).backgroundColor'), 'rgb(241, 244, 248)');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".app-shell")).backgroundColor'), 'rgb(28, 22, 53)');
    results.push('Adaptive System followed emulated light and dark preferences in the same hidden shell.');
  } catch (error) {
    failures.push('Adaptive System: ' + error.message);
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }
  await click('[data-choice=nordic]');
  await until('Nordic restored', () => evaluate('document.documentElement.dataset.theme === "nordic"'));
  await selectSettings('#settings-tab-layout', 'vertical');
  await until('vertical rail', () => evaluate('!!document.querySelector(".vertical-rail")'));
  await click('.panel-header button');
  await capture('06-nordic-vertical-home');
  results.push('Settings changed the theme and the shell switched to a left vertical tab rail.');

  await invoke('prefs.update', { values: { locale: 'sv' } });
  await until('Swedish chrome', () => evaluate('document.documentElement.lang === "sv" && document.querySelector(".omnibox input")?.placeholder === "Sök eller ange en adress"'));
  await capture('07-swedish-home');
  await invoke('prefs.update', { values: { locale: 'tr' } });
  await until('Turkish chrome', () => evaluate('document.documentElement.lang === "tr" && document.querySelector(".omnibox input")?.placeholder === "Ara veya adres gir"'));
  await capture('08-turkish-home');
  results.push('Swedish and Turkish rendering updated through the actual scoped preference bridge.');
  await invoke('prefs.update', { values: { locale: 'en-US', shellZoom: 150 } });
  await until('150 percent shell scaling', () => evaluate('getComputedStyle(document.querySelector(".app-shell")).zoom === "1.5"'));
  assert.equal(await evaluate(`(() => {
    const { width, height } = document.querySelector(".app-shell").getBoundingClientRect();
    return Math.abs(width - innerWidth) <= 1 && Math.abs(height - innerHeight) <= 1;
  })()`), true);
  await capture('09-shell-150-percent');
  results.push('The 150 percent shell scale stays within the native client width.');
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const fixtureUrl = `http://127.0.0.1:${fixture.address().port}/settings`;
  await invoke('browser.navigate', { url: fixtureUrl });
  await until('Native test page visible', async () => {
    const state = await invoke('browser.state');
    return state.url === fixtureUrl && state.pageVisible && !state.loading &&
      state.tabs.some(tab => tab.id === state.activeId && tab.title === 'Settings layout fixture');
  });
  await click('.nav-row .icon-button:last-child');
  await click('.browser-menu button[role=menuitem]', 'Settings');
  await until('Settings covers the native site', async () => !(await invoke('browser.state')).pageVisible);
  await click('.settings-fold-actions button', 'Expand all');
  await until('expanded at scaled size', async () => await openCategories() === 16);
  const scaledSettings = await settingsGeometry();
  assert.ok(scaledSettings.startsBelowChrome && scaledSettings.endsAboveStatus && scaledSettings.cardFits && scaledSettings.scrolls);
  await until('permission controls',()=>evaluate('document.querySelectorAll("#settings-category-privacy + .disclosure-body .stack .guard-fields select").length===5'));
  assert.equal(await evaluate('[...document.querySelectorAll(".guard")].every(node=>node.scrollWidth<=node.clientWidth+2)'),true);
  const shield = await invoke('privacy.status');
  await until('Privacy Shield control in Settings', () => evaluate('!!document.querySelector("[data-privacy-shield]")'));
  await invoke('privacy.settings', { enabled: !shield.enabled });
  await until('Privacy Shield updates from a profile event', () =>
    evaluate(`document.querySelector("[data-privacy-shield]").checked === ${!shield.enabled}`));
  await invoke('privacy.settings', { enabled: shield.enabled });
  if (shield.available) {
    const origin = new URL(fixtureUrl).origin;
    await click('[data-tracking-exception]');
    await until('settings site tracker exception is saved by origin', async () => {
      const status = await invoke('privacy.status');
      const error = await evaluate('document.querySelector("#settings-category-privacy")?.parentElement.querySelector("[role=alert]")?.textContent');
      if (error) throw Error(error);
      return status.exceptions.includes(origin);
    });
    await until('site tracker exception remains checked', () => evaluate('document.querySelector("[data-tracking-exception]").checked'));
    await click('[data-tracking-exception]');
    await until('settings site tracker exception is removed', async () =>
      !(await invoke('privacy.status')).exceptions.includes(origin));
  }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until('Escape restores the original website', async () => {
    const state = await invoke('browser.state');
    return state.url === fixtureUrl && state.pageVisible && await evaluate('!document.querySelector(".panel-settings")');
  });
  results.push('Full-width settings scrolls at 150 percent and Escape restores the original native site.');
  const normal = await invoke('browser.state');
  const scope = {id:normal.activeId,origin:new URL(fixtureUrl).origin};
  const secure = (op, values={}) => invoke('browser.security',{op,...scope,...values});
  assert.equal((await secure('read')).origin,scope.origin);
  assert.equal((await secure('pause',{value:15})).pause > Date.now(),true);
  assert.equal((await secure('pause',{value:-1})).pause,undefined);
  await secure('rule',{key:'sound',value:'block'});
  assert.equal((await invoke('browser.state')).tabs.find(tab=>tab.id===scope.id).muted,true);
  await secure('rule',{key:'camera',value:'block'});
  await invoke('browser.isolate');
  const isolated = await invoke('browser.state');
  assert.ok(isolated.tabs.find(tab=>tab.id===isolated.activeId).isolated);
  await invoke('browser.navigate',{url:fixtureUrl});
  await until('Isolated page load',async()=> (await invoke('browser.security',{op:'read'})).origin===scope.origin);
  const separate = await invoke('browser.security',{op:'read'});
  assert.equal(separate.ephemeral,true);
  assert.equal(separate.collect,false);
  assert.deepEqual(separate.rules,{});
  await invoke('browser.close',{id:isolated.activeId});
  assert.equal((await secure('read')).rules[scope.origin].camera,'block');
  await secure('reset',{site:scope.origin});
  assert.equal((await invoke('browser.state')).tabs.find(tab=>tab.id===scope.id).muted,false);
  assert.deepEqual(Object.keys(await invoke('credentials.health')).sort(),['insecure','reused','short','total']);
  results.push('Temporary pauses, sound policy, isolated permissions and aggregate password checks verified.');
  const bookmarkedUrl = new URL('/never-visited', fixtureUrl).href;
  await invoke('library.addBookmark', { url: bookmarkedUrl, title: 'Fixture archive bookmark' });
  assert.equal((await invoke('library.suggestions', { query: 'fixture archive' }))[0].source, 'bookmark');
  await until('actual visit available in address suggestions', async () =>
    (await invoke('library.suggestions', { query: 'Settings layout fixture' })).some(row => row.url === fixtureUrl));
  await evaluate('document.querySelector(".omnibox input").focus(); document.querySelector(".omnibox input").select()');
  await send('Input.insertText', {text: 'f'});
  await until('first-letter history and bookmarks', () => evaluate('!!document.querySelector(".suggestions [data-source=history]") && !!document.querySelector(".suggestions [data-source=bookmark]")'));
  await click('.suggestion-filters button[aria-label="History"]');
  await until('history scope', () => evaluate('!!document.querySelector(".suggestions [data-source=history]") && !document.querySelector(".suggestions [data-source=bookmark]")'));
  await click('.suggestion-filters button[aria-label="History"]');
  await until('combined scope', () => evaluate('!!document.querySelector(".suggestions [data-source=bookmark]")'));
  await evaluate(`(() => {
    const input = document.querySelector(".omnibox input");
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Fixture archive bookmark");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await until('bookmark appears above visible website', async () => (await invoke('browser.state')).chromeOverlay &&
    await evaluate('document.querySelector(".suggestions [role=option] strong")?.textContent === "Fixture archive bookmark"'));
  assert.equal((await invoke('browser.state')).url, fixtureUrl);
  await invoke('prefs.update', { values: { suggestBookmarks: false } });
  await until('bookmark toggle hides bookmark but keeps search', () => evaluate('!document.querySelector(".suggestions [data-source=bookmark]") && !!document.querySelector("#suggestion-0")'));
  assert.deepEqual(await invoke('library.suggestions', { query: 'fixture archive' }), []);
  assert.ok((await invoke('library.suggestions', { query: 'Settings layout fixture' })).length);
  await invoke('prefs.update', { values: { suggestBookmarks: true } });
  await until('bookmark toggle restores results', () => evaluate('!!document.querySelector(".suggestions [data-source=bookmark]")'));
  await evaluate('document.querySelector(".omnibox input").focus()');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until('exact bookmark redirects on Enter', async () => (await invoke('browser.state')).url === bookmarkedUrl);
  results.push('Live omnibox merged local history and bookmark sources, respected the source switch, and opened an exact title match.');
  await until('second history record exists', async () =>
    (await invoke('library.history')).some(row => row.url === bookmarkedUrl));
  await evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", ctrlKey: true, bubbles: true, cancelable: true }))');
  await until('history from Ctrl+H leaves the website visible', async () => {
    const state = await invoke('browser.state');
    return state.url === bookmarkedUrl && state.pageVisible && state.chromeOverlay &&
      await evaluate('document.querySelectorAll(".history-quick .history-row").length >= 2');
  });
  assert.ok(await evaluate(`(() => {
    const popup = document.querySelector(".history-quick").getBoundingClientRect();
    const entry = document.querySelector(".history-quick .history-row");
    const row = entry.getBoundingClientRect();
    const chrome = document.querySelector(".chrome").getBoundingClientRect();
    const extra = Array.from({ length: 30 }, () => entry.cloneNode(true));
    entry.parentElement.append(...extra);
    const scroll = document.querySelector(".history-quick .history-scroll");
    const bounded = scroll.scrollHeight > scroll.clientHeight &&
      document.querySelector(".history-quick").getBoundingClientRect().bottom < innerHeight;
    extra.forEach(node => node.remove());
    return bounded && popup.top >= chrome.bottom && popup.right <= innerWidth && popup.left > innerWidth / 2 &&
      popup.bottom < innerHeight && row.height < 65;
  })()`));
  await click('.history-open-full');
  await until('history management occupies the content area', async () =>
    !(await invoke('browser.state')).pageVisible && await evaluate('!!document.querySelector(".history-full .history-day")'));
  assert.ok(await evaluate(`(() => {
    const full = document.querySelector(".history-full").getBoundingClientRect();
    return Math.abs(full.top - document.querySelector(".chrome").getBoundingClientRect().bottom) <= 1 &&
      Math.abs(full.bottom - document.querySelector(".status-bar").getBoundingClientRect().top) <= 1;
  })()`));
  await evaluate(`(() => {
    const field = document.querySelector(".history-full input[type=search]");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "never-visited");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await until('full history search finds one entry', () => evaluate('document.querySelectorAll(".history-full .history-row").length === 1'));
  await click('.history-full .history-row input[type=checkbox]');
  await until('history selection exposes the bulk action', () =>
    evaluate('document.querySelectorAll(".history-full .history-actions button").length === 2'));
  await evaluate('document.querySelector(".history-full .history-actions button:not(.history-clear)").click()');
  await until('selected history row is removed only from history', async () => {
    const rows = await invoke('library.history');
    return !rows.some(row => row.url === bookmarkedUrl) && rows.some(row => row.url === fixtureUrl) &&
      (await invoke('library.bookmarks')).some(row => row.url === bookmarkedUrl);
  });
  await click('.history-full .history-heading .icon-button');
  await invoke('browser.open', { url: fixtureUrl });
  const closedTab = (await invoke('browser.state')).activeId;
  await invoke('browser.close', { id: closedTab });
  await click('.history-toolbar');
  await evaluate('document.querySelector(".history-quick .history-views button:last-child").click()');
  await until('recently closed appears in quick history', () => evaluate('!!document.querySelector(".history-quick .history-link")'));
  await click('.history-quick .history-link');
  await until('recent history restores the selected tab', async () => {
    const state = await invoke('browser.state');
    return state.activeId === closedTab && !state.recentlyClosed.some(row => row.id === closedTab);
  });
  results.push('History opens above the active site, searches and deletes selected rows from a full view, and restores a recently closed tab.');
  await click('.profile-toolbar');
  await until('profile switcher is a compact overlay', async () => {
    const state = await invoke('browser.state');
    return state.pageVisible && state.chromeOverlay && await evaluate('!!document.querySelector(".profiles-quick .profile-avatar")');
  });
  await click('.profiles-quick .profile-footer button:first-child');
  await until('new profile form offers name and color', () =>
    evaluate('!!document.querySelector(".profile-editor input") && !!document.querySelector(".profile-editor select")'));
  await click('.profile-editor-actions button:first-child');
  await click('.profiles-quick .profile-footer button:last-child');
  await until('profile settings opens full manager', () =>
    evaluate('!!document.querySelector("#settings-category-profiles + .disclosure-body .browser-profiles select")'));
  await click('.panel-settings .panel-header .icon-button');
  results.push('Profile switching leaves the site visible, offers an aligned profile form, and opens startup preferences in Settings.');
  await invoke('browser.tabAction', { action: 'vertical' });
  await invoke('browser.home');
  await invoke('prefs.update', { values: { locale: 'sv', theme: 'midnight', shellZoom: 100 } });
  await until('Swedish screenshot locale', () => evaluate('document.documentElement.lang === "sv" && document.querySelector(".omnibox input")?.placeholder === "Sök eller ange en adress"'));
  await click('.nav-row .icon-button:last-child');
  await click('.browser-menu button[role=menuitem]', 'Inställningar');
  await until('localized full settings', () => evaluate('document.querySelector(".panel-settings .panel-header h1")?.textContent === "Inställningar"'));
  await capture('10-full-settings-sv');
  const settingsSnapshot = await evaluate(`(() => {
    const source = document.documentElement;
    const clone = source.cloneNode(true);
    const from = source.querySelectorAll("input, select");
    clone.querySelectorAll("input, select").forEach((control, index) => {
      const original = from[index];
      if (control instanceof HTMLSelectElement) {
        for (const entry of control.options) entry.toggleAttribute("selected", entry.value === original.value);
      } else if (control.type === "checkbox") {
        control.toggleAttribute("checked", original.checked);
      } else {
        control.setAttribute("value", original.value);
      }
    });
    clone.querySelectorAll('script, link[rel="stylesheet"]').forEach(node => node.remove());
    const style = document.createElement("style");
    style.textContent = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText)).join("\\n");
    clone.querySelector("head").append(style);
    return "<!doctype html>" + clone.outerHTML;
  })()`);
  let standalone = settingsSnapshot;
  const localAssets = new Set(Array.from(standalone.matchAll(/\/assets\/[\w/.-]+\.(?:svg|png)/gu), match => match[0]));
  for (const asset of localAssets) {
    const mime = asset.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    const contents = await readFile(path.join(root, asset.slice(1)));
    standalone = standalone.replaceAll(asset, `data:${mime};base64,${contents.toString('base64')}`);
  }
  await writeFile(path.join(dir, 'settings-full-sv.html'), standalone);
  const info = await invoke('runtime.info');
  await writeFile(path.join(dir,'result.json'), JSON.stringify({ headless: true, info, passed: failures.length === 0, results, failures }, null, 2));
  console.log(results.length + ' renderer smoke checks passed.');
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  await writeFile(path.join(dir,'result.json'), JSON.stringify({ passed: false, results, failures, error: error.message, output }, null, 2));
  throw error;
} finally {
  fixture.close();
  if (browserUrl) {
    const browser = await cdp(browserUrl).catch(() => undefined);
    if (browser) await Promise.race([browser('Browser.close').catch(() => {}), wait(900)]);
  }
  for (const socket of sockets) socket.close();
  if (processUnderTest.exitCode === null) processUnderTest.kill();
}
