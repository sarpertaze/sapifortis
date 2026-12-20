import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appDialogs } from '../../src/main/platform/app-dialog';
import { app, BrowserWindow, clipboard, dialog, session, WebContentsView, type MessageBoxOptions } from 'electron';
import { CredentialService } from '../../src/main/services/credentials.js';
import { BrowserDataStore } from '../../src/main/services/data-store.js';
import type { ServiceContext } from '../../src/main/services/downloads.js';
import { parsePasswordCsv } from '../../src/main/services/password-csv.js';

const main = 'https://sapifortis-autofill.invalid';
const other = 'https://sapifortis-other.invalid';
const login = '<form method="post"><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="current-password"></form>';
const address = '<form method="post"><input id="email" autocomplete="email"><input id="street" autocomplete="street-address"><input id="zip" autocomplete="postal-code"></form>';
const synthetic = { username: 'autofill-synthetic-account', password: 'autofill-synthetic-password', email: 'autofill-synthetic-address@example.invalid' };
type Choices = { pageToken: string | null; passwords: { id: string; username: string }[];
  addresses: { id: string; email: string }[]; canCapture: boolean };
type Listing = Pick<Choices, 'passwords' | 'addresses'> & { exclusions: string[]; available: boolean };
type Preview = { token: string; added: number; duplicate: number; invalid: number; conflicts: { id: string; site: string; username: string }[] };

async function checkCsv(root: string, owner: ServiceContext, data: BrowserDataStore) {
  const active = { ...owner, profileId: 'csv-fixture' };
  const source = path.join(root, 'synthetic-import.csv');
  const destination = path.join(root, 'synthetic-export.csv');
  let allowExport = false;
  let authCount = 0;
  let consentCount = 0;
  const vault = new CredentialService(root, data, () => {}, async () => 'tr', async (context, locale) => {
    assert.equal(context.profileId, active.profileId);
    assert.equal(locale, 'tr');
    assert.ok(consentCount > authCount);
    ++authCount;
    return allowExport;
  });
  const call = (action: string, input = {}, context: ServiceContext = active) => vault.handle(context, action, input, () => context);
  const preview = () => call('importCsvPreview') as Promise<Preview>;
  const apply = (token: string, replaceIds: string[] = []) => call('importCsvApply', { token, replaceIds });
  const openDialog = dialog.showOpenDialog;
  const saveDialog = dialog.showSaveDialog;
  const message = appDialogs.showMessageBox;
  try {
    await call('savePassword', { origin: main, username: 'replace-fixture', password: 'original-fixture' });
    await call('savePassword', { origin: other, username: 'same-fixture', password: 'same-fixture-value' });
    await writeFile(source, [
      'name,url,username,password',
      `New,${main},added-fixture,"escaped,""fixture"""`,
      `New,${main},added-fixture,"escaped,""fixture"""`,
      `Duplicate,${other}/different-path,same-fixture,same-fixture-value`,
      `Conflict,${main}/login,replace-fixture,changed-fixture`,
      'Invalid,file:///example.invalid,invalid-fixture,invalid-fixture-value',
      'Legacy,http://example.invalid/legacy,,legacy-fixture-value',
      `Ambiguous,${other},ambiguous-fixture,alpha-fixture`,
      `Ambiguous,${other},ambiguous-fixture,beta-fixture`,
    ].join('\r\n'));
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [source] })) as typeof openDialog;
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: destination })) as typeof saveDialog;
    appDialogs.showMessageBox = (async (_window: BrowserWindow, options: MessageBoxOptions) => {
      assert.equal(options.type, 'warning');
      ++consentCount;
      return { response: 1, checkboxChecked: false };
    }) as typeof message;

    const first = await preview();
    assert.deepEqual({ added: first.added, duplicate: first.duplicate, invalid: first.invalid }, { added: 2, duplicate: 2, invalid: 3 });
    assert.equal(first.conflicts.length, 1);
    assert.deepEqual(Object.keys(first.conflicts[0]).sort(), ['id', 'site', 'username']);
    assert.equal((await call('list') as Listing).passwords.length, 2);
    await assert.rejects(call('importCsvApply', { token: first.token, replaceIds: [] }, owner), /preview expired/u);
    assert.deepEqual(await apply(first.token), { imported: 2, replaced: 0, skipped: 6 });
    await assert.rejects(apply(first.token), /preview expired/u);
    await active.activeContents!.loadURL(main + '/login');
    for (let tick = 0; tick < 100 && active.activeContents!.isLoadingMainFrame(); ++tick) await delay(10);
    const fromCsv = await call('suggestions') as Choices;
    const imported = fromCsv.passwords.find(item => item.username === 'added-fixture');
    assert.ok(imported);
    assert.deepEqual(await call('fill', { type: 'password', id: imported.id, pageToken: fromCsv.pageToken }), { filled: 2 });
    assert.equal(await active.activeContents!.executeJavaScript(
      `document.querySelector('#password').value === 'escaped,"fixture"'`), true);
    const second = await preview();
    assert.deepEqual(await apply(second.token, [second.conflicts[0].id]), { imported: 0, replaced: 1, skipped: 7 });
    const stale = await preview();
    await call('savePassword', { origin: other, username: 'additional-fixture', password: 'another-fixture' });
    await assert.rejects(apply(stale.token), /Saved passwords changed/u);
    await assert.rejects(call('savePassword', { origin: 'http://example.invalid', username: 'new-fixture', password: 'test-fixture' }), /HTTPS/u);
    const saved = await call('list') as { passwords: Array<{ id: string; origin: string; username: string }> };
    const legacy = saved.passwords.find(row => row.origin === 'http://example.invalid')!;
    assert.ok(legacy);
    await call('savePassword', { id: legacy.id, origin: legacy.origin, username: '', password: 'updated-legacy-fixture' });
    active.session.protocol.handle('http', () => new Response('<!doctype html>' + login, { headers: { 'content-type': 'text/html' } }));
    await active.activeContents!.loadURL('http://example.invalid/legacy');
    for (let tick = 0; tick < 100 && active.activeContents!.isLoadingMainFrame(); ++tick) await delay(10);
    assert.deepEqual(await call('suggestions'), { origin: null, pageToken: null, canCapture: false, passwords: [], addresses: [] });
    await assert.rejects(call('exportCsv', {}, { ...active, privateMode: true }), /regular window/u);

    assert.equal(await call('exportCsv'), null);
    await assert.rejects(readFile(destination), /ENOENT/u);
    allowExport = true;
    assert.deepEqual(await call('exportCsv'), { exported: 5 });
    const bytes = await readFile(destination);
    assert.equal(parsePasswordCsv(bytes).entries.some(row =>
      row.username === 'replace-fixture' && row.password === 'changed-fixture'), true);
    assert.equal(parsePasswordCsv(bytes).entries.some(row =>
      row.username === 'added-fixture' && row.password === 'escaped,"fixture"'), true);
    assert.equal(parsePasswordCsv(bytes).entries.some(row =>
      row.url === 'http://example.invalid' && row.username === '' && row.password === 'updated-legacy-fixture'), true);
    await assert.rejects(call('exportCsv'), /new CSV file name/u);
    assert.equal((await readFile(destination)).equals(bytes), true);
    await assert.rejects(vault.handle(active, 'exportCsv', {}, () => owner), /active profile changed/u);
    assert.equal(authCount, 3);
    const bulk = Array.from({ length: 501 }, (_, i) => 'https://bulk' + i + '.invalid/login;demo;" a;""b "');
    await writeFile(source, Buffer.from('\ufeffWeb sitesi;Kullan\u0131c\u0131 ad\u0131;Parola\r\n' + bulk.join('\r\n'), 'utf16le'));
    const many = await preview();
    assert.equal(many.added, 501);
    assert.deepEqual(await apply(many.token), { imported: 501, replaced: 0, skipped: 0 });
    assert.equal((await call('list') as Listing).passwords.length, 506);
    assert.equal((await preview()).duplicate, 501);
    console.log('Password CSV fixture passed: preview, conflict opt-in, stale/private guard, approval, roundtrip, and no overwrite.');
  } finally {
    dialog.showOpenDialog = openDialog;
    dialog.showSaveDialog = saveDialog;
    appDialogs.showMessageBox = message;
    vault.dispose();
  }
}

async function checkAccess(root: string, data: BrowserDataStore, owner: ServiceContext) {
  let allow = false;
  let current = owner;
  let duringConsent = async () => {};
  const requests: string[] = [];
  const vault = new CredentialService(root, data, () => {}, async () => 'tr', async (_, locale, action) => {
    assert.equal(locale, 'tr');
    requests.push(action);
    await duringConsent();
    return allow;
  });
  const call = (action: string, input = {}) => vault.handle(owner, action, input, () => current);
  const original = clipboard.write;
  let writes = 0;
  try {
    clipboard.write = async items => {
      ++writes;
      assert.equal(items.length, 1);
      assert.equal(await (await items[0].getType('text/plain')).text(), synthetic.password);
      assert.ok(items[0].types.some(type => type.includes('ExcludeClipboardContentFromMonitorProcessing')));
    };
    await call('savePassword', { origin: main, username: synthetic.username, password: synthetic.password });
    const { id } = (await call('list') as Listing).passwords[0];
    assert.equal(await call('reveal', { id }), null);
    assert.equal(await call('copy', { id }), null);
    assert.equal(writes, 0);
    allow = true;
    assert.deepEqual(await call('reveal', { id }), { password: synthetic.password });
    assert.deepEqual(await call('copy', { id }), { copied: true });
    assert.deepEqual(requests, ['reveal', 'copy', 'reveal', 'copy']);
    await assert.rejects(vault.handle({ ...owner, privateMode: true }, 'reveal', { id }, () => owner), /regular window/);
    duringConsent = async () => { throw new Error('No Windows verification provider'); };
    assert.deepEqual(await call('reveal', { id }), { verificationFailed: true });
    assert.deepEqual(await call('copy', { id }), { verificationFailed: true });
    assert.equal(writes, 1);
    duringConsent = async () => { current = { ...owner, profileId: 'different' }; };
    await assert.rejects(call('copy', { id }), /profile changed/);
    current = owner;
    duringConsent = async () => { await call('removePassword', { id }); };
    await assert.rejects(call('reveal', { id }), /password changed/);
    assert.equal(writes, 1);
    console.log('PASS individual Windows consent requests, cancellation, copy payload, private/stale/profile protections.');
  } finally { clipboard.write = original; vault.dispose(); }
}

async function run() {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(path.join(parent, 'sapifortis-autofill-fixture-'));
  app.setPath('userData', root);
  app.enableSandbox();
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const ses = session.fromPartition('autofill-test');
  ses.protocol.handle('https', request => {
    const target = new URL(request.url);
    assert.ok([main, other].includes(target.origin));
    const page = target.pathname === '/other-action' ? login.replace('<form', `<form action="${other}"`) :
      target.pathname === '/identity' ? '<form action="/identity"><input id="username" name="identifier" type="text" autocomplete="username webauthn"><input type="password" name="hiddenPassword" hidden><button name="action">Next</button></form>' :
      target.pathname === '/challenge' ? '<form><input id="password" type="password" autocomplete="current-password"></form>' :
      target.pathname === '/plain' ? '<form><input name="first_name"><input id="email" type="email"><input name="postalCode"></form>' :
      target.pathname === '/address' ? address : login;
    return new Response('<!doctype html>' + page, { headers: { 'content-type': 'text/html' } });
  });
  const window = new BrowserWindow({ show: false, webPreferences: { preload: path.resolve("dist/credential-events.cjs"), session: ses, sandbox: true, contextIsolation: true } });
  // Exercise real Chromium form controls in a hidden temporary window.
  window.isFocused = () => true;
  const data = new BrowserDataStore(root);
  let vault = new CredentialService(root, data, () => {});
  const owner: ServiceContext = { profileId: 'default', privateMode: false, window, session: ses, activeContents: window.webContents };
  const call = (action: string, input = {}, active: ServiceContext = owner) => vault.handle(active, action, input, () => active);
  const choices = () => call('suggestions') as Promise<Choices>;
  const listing = (context?: ServiceContext) => call('list', {}, context) as Promise<Listing>;
  const load = async (base: string, route: string) => {
    await window.loadURL(base + route);
    for (let tick = 0; tick < 100 && window.webContents.isLoadingMainFrame(); ++tick) await delay(10);
    assert.equal(window.webContents.isLoadingMainFrame(), false);
  };
  const checkValue = async (id: string, value: string) => {
    const matches = await window.webContents.executeJavaScript(
      `document.querySelector(${JSON.stringify('#' + id)}).value === ${JSON.stringify(value)}`);
    assert.equal(matches, true, id + ' did not receive the expected fixture value');
  };
  try {
    assert.equal((await listing()).available, true);
    await call('savePassword', { origin: main, username: synthetic.username, password: synthetic.password });
    await call('saveAddress', { name: 'Fixture account', email: synthetic.email, streetAddress: 'Fixture lane', postalCode: '12345' });
    const initial = await listing();
    assert.equal(initial.passwords.length, 1);
    assert.equal(initial.addresses.length, 1);
    assert.equal(Object.hasOwn(initial.passwords[0], 'password'), false);
    assert.equal((await listing({ ...owner, profileId: 'isolated' })).passwords.length, 0);
    assert.equal((await listing({ ...owner, privateMode: true })).addresses.length, 0);
    assert.doesNotMatch(JSON.stringify(data.export(owner.profileId)), /autofill-synthetic/u);
    vault.dispose();
    const file = await readFile(path.join(root, 'browser-vault.sqlite'));
    for (const probe of Object.values(synthetic)) assert.equal(file.includes(Buffer.from(probe)), false);
    vault = new CredentialService(root, data, () => {}, async () => 'tr');
    assert.deepEqual((await listing()).passwords, initial.passwords);

    await load(main, '/login');
    const hints: string[] = [];
    vault.watch(window.webContents, () => owner, value => hints.push(value), {
      bounds: () => ({ x: 0, y: 0, width: 800, height: 500 }), manage: () => {},
    });
    const popup = () => window.contentView.children.find((view): view is WebContentsView =>
      view instanceof WebContentsView && view.webContents !== window.webContents);
    async function openPopup(selector: string) {
      const wc = window.webContents;
      wc.debugger.attach();
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const bottom = await wc.executeJavaScript('(()=>{const f=document.querySelector(' + JSON.stringify(selector) +
        ');f.focus();return f.getBoundingClientRect().bottom})()');
      for (let i = 0; i < 100 && !popup(); ++i) await delay(20);
      const menu = popup();
      assert.ok(menu, 'field popup was not attached');
      await delay(120);
      assert.equal(menu.getBounds().y, Math.round(bottom) + 5);
      assert.equal(await menu.webContents.executeJavaScript('document.querySelectorAll("button").length'), 2);
      return menu;
    }
    const password = await choices();
    assert.ok(password.canCapture && password.pageToken);
    assert.deepEqual(password.passwords, initial.passwords);
    const fill = { type: 'password', id: password.passwords[0].id, pageToken: password.pageToken };
    assert.deepEqual(await call('fill', fill), { filled: 2 });
    await checkValue('username', synthetic.username);
    await checkValue('password', synthetic.password);
    await assert.rejects(call('fill', fill), /page changed/u);
    const stale = await choices();
    await load(main, '/login');
    await assert.rejects(call('fill', { ...fill, pageToken: stale.pageToken }), /page changed/u);
    await checkValue('password', '');
    await load(other, '/login');
    const foreign = await choices();
    assert.equal(foreign.passwords.length, 0);
    await assert.rejects(call('fill', { ...fill, pageToken: foreign.pageToken }), /unavailable/u);
    await load(main, '/other-action');
    const foreignAction = await choices();
    assert.equal(foreignAction.canCapture, false);
    assert.equal(foreignAction.passwords.length, 0);

    await load(main, '/identity');
    const menu = await openPopup('#username');
    const menuText = await menu.webContents.executeJavaScript('document.body.innerText');
    assert.ok(menuText.includes(synthetic.username) && !menuText.includes(synthetic.password));
    menu.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: 90, y: 52, clickCount: 1 });
    menu.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: 90, y: 52, clickCount: 1 });
    await delay(250);
    await checkValue('username', synthetic.username);
    assert.equal(popup(), undefined);
    window.webContents.debugger.detach();
    await load(main, '/identity');
    const identity = await choices();
    assert.equal(identity.canCapture, false);
    assert.deepEqual(await call('fill', { ...fill, pageToken: identity.pageToken }), { filled: 1 });
    await checkValue('username', synthetic.username);
    await load(main, '/challenge');
    const challenge = await choices();
    assert.equal(challenge.canCapture, true);
    assert.deepEqual(await call('fill', { ...fill, pageToken: challenge.pageToken }), { filled: 1 });
    await checkValue('password', synthetic.password);

    const original = appDialogs.showMessageBox;
    let offers = 0;
    try {
      appDialogs.showMessageBox = (async (_window: BrowserWindow, options: MessageBoxOptions) => {
        ++offers;
        assert.equal(options.detail, main + '\n' + synthetic.username);
        assert.equal(options.buttons?.[1], 'G\u00fcncelle');
        return { response: 0, checkboxChecked: false };
      }) as typeof original;
      const submit = () => window.webContents.executeJavaScript(
        'document.forms[0].onsubmit=e=>e.preventDefault();document.forms[0].requestSubmit()', true);
      await submit();
      await delay(100);
      assert.equal(offers, 0);
      window.webContents.debugger.attach();
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      await window.webContents.executeJavaScript('document.querySelector("input").value="";document.querySelector("input").focus()', true);
      await window.webContents.insertText('fixture-updated');
      window.webContents.debugger.detach();
      await delay(100);
      assert.ok(hints.includes('fill'), 'missing fill hint');
      assert.ok(hints.includes('save'), 'missing save hint');
      await submit();
      for (let i = 0; !offers && i < 50; i++) await delay(20);
      assert.equal(offers, 1);
      await call('settings', { offerSave: false });
      await submit();
      await delay(100);
      assert.equal(offers, 1);
      await call('settings', { offerSave: true });
    } finally { appDialogs.showMessageBox = original; }

    // New account typed across documents, followed by an immediate cross-origin redirect.
    await load(main, '/identity');
    const submitStep = (value: string, redirect = '') => window.webContents.executeJavaScript(
      'document.querySelector("input").value=' + JSON.stringify(value) +
      ';document.forms[0].onsubmit=e=>e.preventDefault();document.forms[0].requestSubmit();' + redirect, true);
    await submitStep('first-time-fixture@example.invalid');
    await load(main, '/challenge');
    const prompts: MessageBoxOptions[] = [];
    try {
      appDialogs.showMessageBox = (async (_window: BrowserWindow, options: MessageBoxOptions) => {
        prompts.push(options);
        return { response: 1, checkboxChecked: false };
      }) as typeof original;
      await submitStep('fixture-only', 'location.href="' + other + '/login";void 0');
      for (let i = 0; (await listing()).passwords.length < 2 && i < 50; ++i) await delay(20);
      assert.equal(prompts.length, 1);
      assert.equal(prompts[0].detail, main + '\nfirst-time-fixture@example.invalid');
      assert.equal(prompts[0].buttons?.[1], 'Kaydet');
      const added = (await listing()).passwords.find(row => row.username === 'first-time-fixture@example.invalid');
      assert.ok(added);
      assert.equal((await choices()).passwords.length, 0);
      await call('removePassword', { id: added.id });
    } finally { appDialogs.showMessageBox = original; }

    await load(main, '/plain');
    await openPopup('#email');
    for (const keyCode of ['Down', 'Enter']) {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    }
    await delay(250);
    await checkValue('email', synthetic.email);
    assert.equal(popup(), undefined);
    window.webContents.debugger.detach();
    await load(main, '/plain');
    const plain = await choices();
    assert.deepEqual(await call('fill', { type: 'address', id: plain.addresses[0].id, pageToken: plain.pageToken }), { filled: 3 });
    await checkValue('email', synthetic.email);
    await load(main, '/address');
    const addresses = await choices();
    assert.equal(addresses.addresses.length, 1);
    const addressInput = { type: 'address', id: addresses.addresses[0].id, pageToken: addresses.pageToken };
    assert.deepEqual(await call('fill', addressInput), { filled: 3 });
    await checkValue('email', synthetic.email);
    await call('addExclusion', { origin: main });
    assert.equal((await choices()).addresses.length, 0);
    await call('removeExclusion', { origin: main });

    await load(main, '/login');
    await window.webContents.executeJavaScript('document.querySelector("#username").value = "new-synthetic-user"; document.querySelector("#password").value = "new-synthetic-value";');
    const nativeConfirm = appDialogs.showMessageBox;
    let confirmations = 0;
    try {
      appDialogs.showMessageBox = (async (_window: BrowserWindow, options: MessageBoxOptions) => {
        assert.equal(options.title, 'Sapifortis Parola Yöneticisi');
        if (confirmations === 2) assert.equal(options.buttons?.[1], 'Güncelle');
        return { response: ++confirmations === 1 ? 0 : 1, checkboxChecked: false };
      }) as typeof nativeConfirm;
      const offer = await choices();
      assert.deepEqual(await call('capture', { pageToken: offer.pageToken }), { saved: false });
      const accept = await choices();
      assert.deepEqual(await call('capture', { pageToken: accept.pageToken }), { saved: true });
      const update = await choices();
      assert.deepEqual(await call('capture', { pageToken: update.pageToken }), { saved: true });
    } finally { appDialogs.showMessageBox = nativeConfirm; }
    assert.equal(confirmations, 3);
    assert.equal((await listing()).passwords.length, 2);
    await call('removePassword', { id: initial.passwords[0].id });
    await call('removeAddress', { id: initial.addresses[0].id });
    assert.equal((await listing()).passwords.length, 1);
    assert.equal((await listing()).addresses.length, 0);
    await checkAccess(root, data, { ...owner, profileId: 'access-fixture' });
    await checkCsv(root, owner, data);
    console.log('Credential fixture passed: encrypted persistence, origin and document binding, one-use selection, private/profile isolation, address fill and consent handling.');
  } finally {
    vault.dispose();
    data.close();
    window.destroy();
    const target = await realpath(root);
    if (path.dirname(target) === parent && path.basename(target).startsWith('sapifortis-autofill-fixture-')) {
      await rm(target, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }
}

void run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
