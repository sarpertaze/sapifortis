import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { app, dialog, Menu, protocol, session, webContents, WebContentsView } from 'electron';
import type { BaseWindow, Session, WebContents } from 'electron';
import { devicePage } from '../../src/main/platform/device-test';
import { createPlatform } from '../../src/main/platform';
import type { ExtensionCompatibilityReport } from '../../src/main/platform/extension-compatibility';
import { BrowserDataStore } from '../../src/main/services/data-store';
import { ExtensionLibrary } from '../../src/main/services/extension-library';
import { runAcrobatAcceptance } from './acrobat-platform-acceptance';
import { developerSigner, zipFixture } from './package-fixtures';
import { verifySidePanels } from './side-panel.electron';

type BrowserState = { url: string; activeId: string; error?: string; splitId?: string; vertical?: boolean; htmlFullscreen: boolean;
  pageVisible: boolean; chromeOverlay: boolean; tabs: { id: string; url: string; title: string; muted: boolean }[];
  findResult?: { matches: number } };
type ExtensionState = { id: string; debuggerGrants?: [string,string][]; token?: string; running?: boolean; mode?: string; loadable?: boolean; scopeExpansion?: string[];
  version?: string; packageHash?: string; publisher?: boolean; limitation?: string; compatibility?: ExtensionCompatibilityReport };

const root = resolve(process.env.SAPIFORTIS_TEST_PLATFORM_ROOT ?? '');
const phase = process.env.SAPIFORTIS_TEST_PLATFORM_PHASE;
const shellUrl = 'sapifortis-fixture://app/index.html';

process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

async function eventually<T>(read: () => Promise<T> | T, accept: (value: T) => boolean, label: string, attempts = 120) {
  let latest: T | undefined;
  for (let i = 0; i < attempts; i++) {
    latest = await read();
    if (accept(latest)) return latest;
    await wait(45);
  }
  assert.fail(`${label}; received ${JSON.stringify(latest)}`);
}

async function translateSelection(contents: WebContents, window: BaseWindow) {
  let menu: Menu | undefined;
  const popup = Menu.prototype.popup;
  Menu.prototype.popup = function () { menu = this; };
  try {
    const coordinates = await contents.executeJavaScript(`(() => {
      const node = document.querySelector('#translate-selection');
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const bounds = range.getBoundingClientRect();
      return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
    })()`);
    contents.debugger.attach('1.3');
    const result = await eventually(async () => {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed', button: 'right', clickCount: 1, ...coordinates,
      });
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased', button: 'right', clickCount: 1, ...coordinates,
      });
      await wait(45);
      return menu?.items.find((item) => /^Google Translate$/iu.test(item.label))?.submenu?.items.find((item) => item.enabled);
    }, Boolean, 'Google Translate registered a native context-menu item');
    result!.click({}, window, contents);
    return result!.label;
  } finally {
    Menu.prototype.popup = popup;
    if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
  }
}

const storeFixtureHosts = new Set(['translate.google.com', 'translate.googleapis.com', 'translate-pa.googleapis.com',
  'www.gstatic.com', 'ssl.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com',
  'chatgpt.com', 'cdn.oaistatic.com', 'sv.wikipedia.org', 'en.wikipedia.org']);

function blockStoreFixtureRequest(details: Electron.OnBeforeRequestListenerDetails) {
  const url = new URL(details.url);
  if (process.env.SAPIFORTIS_PUBLIC_NAV_PROBE==='1' && ['www.google.com','onedio.com','www.onedio.com','en.wikipedia.org'].includes(url.hostname))
    return details.method!=='GET' && details.method!=='HEAD';
  if (process.env.SAPIFORTIS_MATHOPOLIS_PROBE === '1' && url.origin === 'https://mathopolis.com')
    return details.method !== 'GET' && !(['/questions/qdb-get.php','/api/do/'].includes(url.pathname) && details.method === 'POST');
  return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) &&
    url.hostname !== '127.0.0.1' && !storeFixtureHosts.has(url.hostname);
}

async function run() {
  const site = new URL(process.env.SAPIFORTIS_TEST_PLATFORM_SITE ?? 'about:blank');
  const fixtureRoot = realpathSync.native(root);
  assert.equal(dirname(fixtureRoot), realpathSync.native(tmpdir()));
  assert.match(basename(fixtureRoot), /^sapifortis-platform-fixture-/u);
  assert.equal(site.hostname, '127.0.0.1');
  assert.ok(phase === 'install' || phase === 'restart' || phase === 'store');
  app.setPath('userData', fixtureRoot);
  app.setPath('sessionData', join(fixtureRoot, 'Chromium'));
  app.enableSandbox();
  if (phase==='install') app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  protocol.registerSchemesAsPrivileged([{ scheme: 'sapifortis-fixture', privileges: { standard: true, secure: true } }]);
  await app.whenReady();
  const lock = JSON.parse(await readFile(join(process.cwd(), 'engine-lock.json'), 'utf8'));
  assert.equal(process.versions.electron, lock.electron);
  assert.equal(process.versions.chrome, lock.chrome);
  assert.equal(process.versions.node, lock.node);
  session.defaultSession.protocol.handle('sapifortis-fixture', (request) => new Response(
    request.url === shellUrl ? '<!doctype html><title>Trusted fixture shell</title><p>Trusted shell</p>' : undefined,
    { status: request.url === shellUrl ? 200 : 404, headers: { 'Content-Type': 'text/html' } },
  ));

  const visits: { url: string; profileId: string }[] = [];
  const preloadPath = join(root, 'test-preload.cjs');
  const data = phase === 'store' ? new BrowserDataStore(root) : undefined;
  const library = data && new ExtensionLibrary(data);
  const fixtureBookmark = data?.addBookmark('default', { url: new URL('/one', site).href, title: 'Extension fixture bookmark' });
  const hiddenTestWindow = process.env.SAPIFORTIS_TEST_PLATFORM_VISIBLE !== 'true';
  const platform = createPlatform({ dataRoot: root, preloadPath, extensionPreloadPath: join(root, 'extension-context-menu.cjs'), shellUrl, hiddenTestWindow,
    shouldBlockRequest: phase === 'store' ? blockStoreFixtureRequest : ({ url }) => url.startsWith('https://chromewebstore.google.com/'),
    extensionLibrary: (owner, method, args) => library?.handle(owner, method, args),
    notify: () => {}, onVisit: (visit) => { visits.push(visit); data?.recordVisit(visit); } });
  try {
    let window = await platform.openWindow(phase !== 'restart' ? { url: new URL('/one', site).href } : undefined);
    const firstShell = webContents.getAllWebContents().find((contents) => platform.owns(contents));
    assert.ok(firstShell);
    let shell = firstShell;
    if (phase === 'restart') {
      const { startupProfile, startupWorkspace } = JSON.parse(await readFile(join(root, 'expected.json'), 'utf8'));
      assert.equal(platform.context(firstShell).profileId, startupProfile);
      assert.equal((await platform.handle(firstShell, 'browser.state') as { workspaceId: string }).workspaceId, startupWorkspace);
      await platform.handle(firstShell, 'browser.profiles.open', { id: 'default' });
      const defaultShell = webContents.getAllWebContents().find(contents => platform.owns(contents) &&
        platform.context(contents).profileId === 'default');
      assert.ok(defaultShell);
      window.close();
      shell = defaultShell;
      window = platform.context(shell).window;
    }
    const call = (action: string, payload: Record<string, unknown> = {}) => platform.handle(shell, action, payload);
    const state = () => call('browser.state') as Promise<BrowserState>;
    const extensions = () => call('extensions.list') as Promise<ExtensionState[]>;
    const viewport = { x: 0, y: 100, width: 950, height: 500 };
    await call('browser.viewport', viewport);
    const page = () => platform.context(shell).activeContents;
    const waitForPage = (title: string) => eventually(() => page()?.getTitle(), (value) => value === title, title);
    const content = (source: string) => page()!.executeJavaScript(source);
    const row = async (id: string) => (await extensions()).find((entry) => entry.id === id);
    const mark = () => content('document.body.dataset.sapifortisMarker ?? "absent"') as Promise<string>;

    if (phase === 'store') {
      const localChat = process.env.SAPIFORTIS_TEST_CHATGPT_CRX;
      if (localChat) {
        const id = 'hehggadaopoacecdllhhajmbjkdcmajg';
        if (process.env.SAPIFORTIS_TEST_CHAT_RESTART === '1') {
          await waitForPage('Fixture one');
          await eventually(async () => (await row(id))?.running, Boolean, 'restored ChatGPT');
          assert.deepEqual((await row(id))?.debuggerGrants,[[site.origin,'control']]);
          let prompts = 0;
          const originalDialog = dialog.showMessageBox;
          dialog.showMessageBox = async () => { prompts++; return {response:0,checkboxChecked:false}; };
          try {
            await call('extensions.open',{id,surface:'sidebar'});
            const restoredPanel = await eventually(() => window.contentView.children.find((v): v is WebContentsView =>
              v instanceof WebContentsView && v.webContents.getURL() === 'chrome-extension://' + id + '/codex-work-sidepanel.html'), Boolean,'restored panel');
            const tab = JSON.stringify({tabId:page()!.id});
            await restoredPanel!.webContents.executeJavaScript(`chrome.debugger.attach(${tab},'1.3')`);
            assert.equal(page()?.debugger.isAttached(),true);
            assert.equal(prompts,0);
            if (process.env.SAPIFORTIS_TEST_CHAT_UNLOAD === '1') {
              assert.ok(hiddenTestWindow);
              page()!.session.extensions.removeExtension(id);
              await eventually(()=>page()?.debugger.isAttached(),attached=>attached===false,'runtime unload detaches debugger');
              assert.equal((await row(id))?.running,false);
              console.log('External unload revoked live sidebar control');
              return;
            }
            await call('extensions.permission',{id,mode:'off'});
            assert.equal(page()?.debugger.isAttached(),false);
            assert.deepEqual((await row(id))?.debuggerGrants,[]);
            console.log('ChatGPT restart, no second prompt and disable passed');
          } finally { dialog.showMessageBox = originalDialog; }
          return;
        }
        const picker = dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [resolve(localChat)] });
        const candidate = await call('extensions.install', { source: 'store-crx',
          url: `https://chromewebstore.google.com/detail/chatgpt/${id}` }).finally(() => { dialog.showOpenDialog = picker; }) as ExtensionState;
        assert.equal(candidate.publisher, true);
        assert.equal(candidate.id, id);
        const confirm = dialog.showMessageBox;
        dialog.showMessageBox = async (_window: BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => ({
          response: options?.title === 'Extension permissions' && options.detail?.includes('ID ' + id) ? 1 : 0,
          checkboxChecked: false,
        });
        try {
          await call('extensions.permission', { id, mode: 'all-sites', token: candidate.token });
        } finally { dialog.showMessageBox = confirm; }
        const panel = () => window.contentView.children.find((view): view is WebContentsView =>
          view instanceof WebContentsView && view.getVisible() &&
          view.webContents.getURL() === `chrome-extension://${id}/codex-work-sidepanel.html`);
        const original = (await state()).activeId;
        for (const step of ['home', 'home-reopen', 'web', 'reopen']) {
          if (step === 'home') await call('browser.open');
          if (step === 'web') await call('browser.select', { id: original });
          const before = await state();
          await call('browser.viewport', { ...viewport, width: 0, height: 0 });
          await Promise.all([call('extensions.open', { id, surface: 'sidebar' }),
            wait(100).then(() => call('browser.viewport', viewport))]);
          const visible = await eventually(panel, Boolean, step);
          if (step === 'home') {
            const probe = await visible!.webContents.executeJavaScript(`Promise.race([
              chrome.runtime.sendMessage('fixture-kernel'), new Promise(r => setTimeout(() => r('timeout'), 10000))
            ])`);
            assert.deepEqual(probe, { tab: false, method: 'isBrowserElicitationEnabled' });
            await visible!.webContents.executeJavaScript('chrome.offscreen.closeDocument()');
            console.log('ChatGPT offscreen kernel connected without synthetic tab');
          }
          if (step === 'web') {
            await waitForPage('Fixture one');
            assert.equal(new URL(page()!.getURL()).origin, site.origin);
            const run = (source: string) => visible!.webContents.executeJavaScript(source);
            const target = JSON.stringify({tabId: page()!.id});
            let consent = 0, prompts = 0, remember = true;
            dialog.showMessageBox = async (_w: BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => {
              if (options?.title !== 'Extension debugger') return {response:0, checkboxChecked:false};
              assert.ok(options.checkboxLabel);
              assert.equal(options.checkboxChecked,false);
              prompts++;
              return {response:consent,checkboxChecked:remember};
            };
            const attach = () => run(`chrome.debugger.attach(${target}, '1.3')`);
            const detach = () => run(`chrome.debugger.detach(${target})`);
            const dispatchKey = (params: Record<string, unknown>) =>
              run(`chrome.debugger.sendCommand(${target}, 'Input.dispatchKeyEvent', ${JSON.stringify(params)})`);
            const typeText = async (text: string) => {
              for (const key of text) {
                await dispatchKey({type:'rawKeyDown',key,windowsVirtualKeyCode:0});
                await dispatchKey({type:'char',key,text:key,unmodifiedText:key});
                await dispatchKey({type:'keyUp',key,windowsVirtualKeyCode:0});
              }
            };
            const forget = () => call('extensions.forgetDebuggerSite',{id, origin:site.origin});
            try {
              await assert.rejects(run(`chrome.debugger.attach(${target}, '1.3')`));
              consent = 1;
              remember = false;
              await attach();
              await detach();
              assert.equal(prompts,2);
              remember = true;
              await run(`chrome.debugger.attach(${target}, '1.3')`);
              await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Input.insertText', {text:'x'})`));
              await run(`chrome.debugger.detach(${target})`);
              consent = 2;
              await attach();
              assert.equal(prompts,3);
              await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Input.insertText', {text:'x'})`));
              const focusTab = () => run(`chrome.debugger.sendCommand(${target}, 'Emulation.setFocusEmulationEnabled', {enabled:true})`);
              await assert.rejects(focusTab(), /read-only/);
              await assert.rejects(dispatchKey({type:'char',key:'x',text:'x'}), /read-only/);
              const navigateTwo = () => run(`chrome.debugger.sendCommand(${target},'Page.navigate',{url:${JSON.stringify(site.origin+'/two')}})`);
              await assert.rejects(navigateTwo(), /read-only/);
              await forget();
              assert.equal(page()?.debugger.isAttached(),false);
              await content(`document.body.innerHTML = '<button style="position:fixed;inset:0 auto auto 0;width:100px;height:60px">Circle</button>';
                document.querySelector('button').onclick = e => document.body.dataset.clicked = String(e.isTrusted); void 0`);
              const answer = await run(`(async () => {
                const target = ${target};
                await chrome.debugger.attach(target, '1.3');
                const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);
                await send('Page.enable');
                await send('Target.setAutoAttach', {autoAttach:true,flatten:true,waitForDebuggerOnStart:false,filter:[{type:'iframe',exclude:false}]});
                await send('Runtime.enable');
                const {result} = await send('Runtime.evaluate', {expression:'document.body.innerText',returnByValue:true});
                for (const type of ['mousePressed','mouseReleased'])
                  await send('Input.dispatchMouseEvent', {type,x:25,y:25,button:'left',clickCount:1});
                return result.value;
              })()`);
              assert.equal(answer, 'Circle');
              assert.equal(await content('document.body.dataset.clicked'), 'true');
              await content(`document.body.innerHTML='<div id="adiv0" style="position:fixed;left:10px;top:100px;width:240px;height:60px">First</div>';
                window.steps=[];
                for(const type of ['mousemove','mousedown','mouseup','click']) document.addEventListener(type,e=>{
                  if(e.target.id !== 'adiv0') return;
                  window.steps.push(type+':'+e.isTrusted);
                  if(type==='click') {const d=e.target.cloneNode(true);d.textContent=e.target.textContent==='First'?'Second':'Done';e.target.replaceWith(d);}
                });void 0`);
              visible!.webContents.focus();
              const originalFocus = await content('document.hasFocus()');
              await assert.rejects(attach(), /Another debugger/);
              await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Emulation.setFocusEmulationEnabled', {enabled:1})`));
              await focusTab();
              assert.equal(await content('document.hasFocus()'), true);
              for (const stage of ['Second','Done']) {
                if (stage === 'Done') {
                  await detach();
                  await eventually(() => content('document.hasFocus()'), value => value === originalFocus, 'restore focus after disconnect');
                  await assert.rejects(focusTab(), /Debugger is not attached/);
                  await attach();
                  await focusTab();
                }
                for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
                  const params = {type,x:125,y:130,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1};
                  await Promise.race([
                    run(`chrome.debugger.sendCommand(${target},'Input.dispatchMouseEvent',${JSON.stringify(params)})`),
                    wait(2500).then(() => { throw new Error('Mouse dispatch timed out: ' + type); }),
                  ]);
                }
                assert.equal(await content('document.querySelector("#adiv0").textContent'),stage);
              }
              assert.equal(await content('steps.filter(s=>s==="click:true").length'),2);
              await content(`document.body.innerHTML='<textarea name="q"></textarea>';
                const q=document.querySelector('textarea');
                q.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();q.dataset.enter=String(e.isTrusted)}};
                q.focus();void 0`);
              await typeText('onedio çöz');
              assert.equal(await content('document.activeElement.value'),'onedio çöz');
              for (const type of ['keyDown','keyUp']) {
                await dispatchKey({type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})});
              }
              assert.equal(await content('document.activeElement.dataset.enter'),'true');
              for (const invalid of [{commands:['paste']},{commands:['selectAll']},{modifiers:2},{modifiers:4},{isSystemKey:true},{text:'\u0016'},
                {key:'z',code:'KeyV',modifiers:2,windowsVirtualKeyCode:90},{key:'y',code:'KeyY',modifiers:10,windowsVirtualKeyCode:89},
                {windowsVirtualKeyCode:112},{type:'invalid'}]) {
                await assert.rejects(dispatchKey({type:'keyDown',key:'v',code:'KeyV',windowsVirtualKeyCode:86,...invalid}), /Unsupported keyboard/);
              }
              assert.equal(await content('document.activeElement.value'),'onedio çöz');
              for (const type of ['rawKeyDown','keyUp']) {
                await dispatchKey({type,key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
              }
              await typeText('quiz');
              assert.equal(await content('document.activeElement.value'),'quiz');
              console.log('Sidebar keyboard typed Turkish text and dispatched a trusted Enter');
              if (process.env.SAPIFORTIS_INPUT_PROBE === '1') {
                assert.ok(hiddenTestWindow);
                const probe = await readFile('tests/platform/sidebar-input.mjs','utf8');
                const input = await run(`(${probe.replace('export async function', 'async function')})(
                  (method, params) => chrome.debugger.sendCommand(${target}, method, params))`);
                console.log('INPUT_PROBE '+JSON.stringify(input));
                for (const [name,result] of Object.entries(input.quality)) assert.equal(result,true,name);
              }
              await assert.rejects(run(`chrome.debugger.sendCommand({... ${target},sessionId:'foreign'}, 'Page.getFrameTree')`));
              await assert.rejects(run(`chrome.debugger.sendCommand(${target}, 'Network.getAllCookies')`));
              assert.equal(prompts,4);
              consent = 0;
              const goBackToOne = async () => {
                await call('browser.navigate',{url:site.origin+'/one'});
                await waitForPage('Fixture one');
                await attach();
              };
              await call('browser.navigate',{url:site.origin+'/two'});
              await waitForPage('Fixture two');
              assert.equal(page()?.debugger.isAttached(),false);
              console.log('N01 native committed two, detached');
              await assert.rejects(navigateTwo(), /not attached/);
              await assert.rejects(dispatchKey({type:'char',key:'x',text:'x'}), /not attached/);
              await goBackToOne();
              const result = await navigateTwo() as {frameId:string};
              assert.ok(result.frameId);
              await waitForPage('Fixture two');
              assert.equal(page()?.debugger.isAttached(),false);
              await attach();
              const read = await run(`chrome.debugger.sendCommand(${target},'Runtime.evaluate',{expression:'document.title',returnByValue:true})`) as {result:{value:string}};
              assert.equal(read.result.value,'Fixture two');
              console.log('N01 sidebar committed two, detached, reattached and read Fixture two');
              await goBackToOne();
              for (const invalid of [{url:'file:///C:/unavailable'},{url:'javascript:void(0)'},{url:site.origin,headers:{}},
                {url:'https://user@example.org/'}]) {
                await assert.rejects(run(`chrome.debugger.sendCommand(${target},'Page.navigate',${JSON.stringify(invalid)})`));
              }
              assert.equal(page()?.getTitle(),'Fixture one');
              if (process.env.SAPIFORTIS_PUBLIC_NAV_PROBE==='1') {
                assert.ok(hiddenTestWindow);
                for (const destination of ['https://www.google.com/','https://onedio.com/','https://en.wikipedia.org/wiki/Solar_System']) {
                  const prior=dialog.showMessageBox;
                  const origin=new URL(destination).origin;
                  const googleInput = process.env.SAPIFORTIS_GOOGLE_INPUT_PROBE === '1' && origin === 'https://www.google.com';
                  dialog.showMessageBox=async (_win:BaseWindow|Electron.MessageBoxOptions,opts?:Electron.MessageBoxOptions)=>({
                    response:opts?.title==='Sapifortis Browser' && opts.detail?.endsWith('→ '+origin) ? 1 :
                      opts?.title==='Extension debugger' && opts.detail?.startsWith(origin+'\n') ? (googleInput ? 2 : 1) : 0,checkboxChecked:false});
                  const start=Date.now();
                  try {
                    const moved=await run(`chrome.debugger.sendCommand(${target},'Page.navigate',{url:${JSON.stringify(destination)}})`)
                      .then(()=>true,()=>false);
                    await eventually(()=>page()?.isLoadingMainFrame(),v=>v===false,'public navigation ready',300);
                    const final=new URL(page()!.getURL()).origin;
                    const detached=!page()!.debugger.isAttached();
                    if (googleInput) assert.ok(moved && detached && final===origin, 'Google search page unavailable at '+final);
                    let read=false;
                    if (moved && detached && final===origin) {
                      await attach();
                      const result=await run(`chrome.debugger.sendCommand(${target},'Accessibility.getFullAXTree',{})`);
                      read=!!result.nodes?.length;
                      if (googleInput) {
                        await focusTab();
                        const point = await content(`(() => {
                          const q = document.querySelector('textarea[name=q],input[name=q]');
                          if (!q || q.value) return null;
                          const box = q.getBoundingClientRect();
                          const x = box.left + box.width/2, y = box.top + box.height/2;
                          return document.elementFromPoint(x,y) === q ? {x,y} : null;
                        })()`);
                        assert.ok(point, 'Google search field missing or covered');
                        for (const type of ['mousePressed','mouseReleased']) {
                          const click = {type,...point,button:'left',clickCount:1};
                          await run(`chrome.debugger.sendCommand(${target},'Input.dispatchMouseEvent',${JSON.stringify(click)})`);
                        }
                        assert.equal(await content('document.activeElement.matches("textarea[name=q],input[name=q]")'),true);
                        await typeText('onedio');
                        assert.equal(await content('document.activeElement.value'),'onedio');
                        console.log('Google search field received onedio without submission');
                      }
                      await detach();
                    }
                    console.log('N09 sidebar',JSON.stringify({origin,final,moved,detached,read,elapsed:Date.now()-start,
                      consent:/consent|captcha|robot/i.test(page()!.getTitle())}));
                  } finally {
                    dialog.showMessageBox=prior;
                    await goBackToOne();
                  }
                }
              }
              await detach();
              await attach();
              await run(`chrome.debugger.sendCommand(${target}, 'Page.enable')`);
              assert.equal(prompts,4);
              const controlled = page()!;
              await call('browser.open');
              assert.equal(controlled.debugger.isAttached(), false);
              await assert.rejects(dispatchKey({type:'char',key:'x',text:'x'}), /not authorized/);
              await call('browser.select', { id: original });
              assert.equal(page(), controlled);
              assert.equal(controlled.debugger.isAttached(), false);
              await attach();
              assert.equal(prompts,4);
              await forget();
              await assert.rejects(attach());
              assert.equal(prompts,5);
              assert.deepEqual((await row(id))?.debuggerGrants,[]);
              consent = 2;
              await attach();
              assert.deepEqual((await row(id))?.debuggerGrants,[[site.origin,'control']]);
              await detach();
              console.log('ChatGPT one-time, remembered read/control, tab switch and revocation passed');
            } finally { dialog.showMessageBox = confirm; }
          }
          assert.equal((await state()).activeId, before.activeId);
          assert.equal((await state()).url, before.url);
          await call('extensions.open', { id, surface: 'sidebar' });
          assert.equal(panel(), visible);
          if (step === 'home') {
            assert.equal(before.url, '');
            await eventually(() => visible!.webContents.mainFrame.framesInSubtree.some(frame =>
              !frame.isDestroyed() && frame.url.startsWith('https://chatgpt.com/') &&
              new URL(frame.url).pathname === '/auth/login'), Boolean, 'ChatGPT sign-in frame', 400);
            console.log('ChatGPT sign-in reached on new tab');
          }
          console.log(JSON.stringify({ step, version: candidate.version, visible: !!visible }));
          await call('extensions.closeSidePanel');
          await eventually(() => !panel(), Boolean, 'closed');
          if (step === 'home-reopen') {
            await call('browser.navigate', { url: new URL('/two', site).href });
            await waitForPage('Fixture two');
          }
        }
        if (process.env.SAPIFORTIS_MATHOPOLIS_PROBE === '1') {
          assert.ok(hiddenTestWindow);
          await call('browser.navigate',{url:'https://mathopolis.com/questions/q.html?year=A2&s=Linear%20Equations&t=quiz'});
          await waitForPage('Question');
          await wait(1500);
          await eventually(()=>content('!!document.querySelector("#adiv0") && !!document.querySelector("#adiv0").innerText.trim() && document.querySelectorAll(\'#content a[href$="#"]\').length>=2'),Boolean,'Mathopolis layout');
          await wait(1400);
          await call('extensions.open',{id,surface:'sidebar'});
          const visible = await eventually(panel, Boolean, 'Mathopolis sidebar');
          await wait(400);
          const target = JSON.stringify({tabId:page()!.id});
          const run = (source: string)=> visible!.webContents.executeJavaScript(source);
          const confirm=dialog.showMessageBox;
          let promptCount=0;
          dialog.showMessageBox=async (_w:BaseWindow | Electron.MessageBoxOptions, opts?:Electron.MessageBoxOptions)=>{
            if(opts?.title==='Extension debugger' && opts.detail?.startsWith('https://mathopolis.com\n')){
              promptCount++;return {response:2,checkboxChecked:true};
            }
            return {response:0,checkboxChecked:false};
          };
          try {
            await content(`window.probeHits=[];window.addEventListener("click",e=>{
              const target=e.target.closest(".answer");
              if(target){ e.preventDefault(); e.stopImmediatePropagation(); window.probeHits.push([target.id,e.isTrusted]); }
            },true);void 0`);
            await content('window.firstProbeText=document.querySelector("#content").innerText;void 0');
            for(const n of [1,2]){
              await content(`document.querySelectorAll('#content a[href$="#"]')[${n-1}].click();void 0`);
              if(n===2) await eventually(()=>content('window.firstProbeText!==document.querySelector("#content").innerText && document.querySelector("#adiv0").textContent.trim().length>1'), Boolean,'Mathopolis question changed');
              await wait(450);
              const dims=await content(`(()=>{const r=document.querySelector('#adiv0').getBoundingClientRect();return [innerWidth,innerHeight,r.x,r.y,r.width,r.height,document.querySelectorAll('#content a[href$="#"]').length]})()`);
              console.log('MATH layout',n, JSON.stringify(dims));
              await run(`chrome.debugger.attach(${target},'1.3')`);
              const send=async (method:string,params:Record<string,unknown>={})=>run(`chrome.debugger.sendCommand(${target},${JSON.stringify(method)},${JSON.stringify(params)})`);
              try {
                visible!.webContents.focus();
                await send('Emulation.setFocusEmulationEnabled',{enabled:true});
                assert.equal(await content('document.hasFocus()'),true);
                await send('Page.enable');
                await send('Runtime.enable');
                const root=await send('DOM.getDocument',{depth:0});
                const point=await send('Runtime.evaluate',{expression:'document.querySelector("#adiv0")'});
                const node=await send('DOM.describeNode',{objectId:point.result.objectId});
                const backendNodeId=node.node.backendNodeId;
                await send('DOM.scrollIntoViewIfNeeded',{backendNodeId});
                const quad=(await send('DOM.getContentQuads',{backendNodeId})).quads[0];
                const x=(quad[0]+quad[4])/2, y=(quad[1]+quad[5])/2;
                const hit=await send('DOM.getNodeForLocation',{x:Math.round(x),y:Math.round(y)});
                console.log('MATH target',n,x,y,!!hit.backendNodeId,!!root.root);
                for (const type of ['mouseMoved','mousePressed','mouseReleased']){
                  const start=Date.now();
                  await send('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,clickCount:type==='mouseMoved'?0:1});
                  console.log('MATH event',n,type,Date.now()-start);
                }
              } finally {await run(`chrome.debugger.detach(${target})`);}
              console.log('MATH captured',JSON.stringify(await content('window.probeHits')));
              assert.deepEqual(await content('window.probeHits'),Array.from({length:n},()=>['adiv0',true]));
            }
            assert.equal(promptCount,1);
            await call('extensions.forgetDebuggerSite',{id,origin:'https://mathopolis.com'});
            console.log('MATH second question changed, one consent, no answer submitted');
          } finally {dialog.showMessageBox=confirm;}
          await call('extensions.closeSidePanel');
        }
        await call('browser.isolate');
        await assert.rejects(call('extensions.open', { id, surface: 'sidebar' }), /regular web tab/);
        assert.equal(panel(), undefined);
        return;
      }
      let debuggerConsent = 1;
      dialog.showMessageBox = async (_window: BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => ({
        response: options?.title === 'Extension debugger' ? debuggerConsent : 1, checkboxChecked: false,
      });
      const targets = [
        ['wikipedia-wikimedia-moder', 'kdcepakhbaeiaddbkcefkmfiafnbeafj'],
        ['google-translate', 'aapbdbdomjkkjkaonfhkkikfgjllcleb'],
        ['chatgpt', 'hehggadaopoacecdllhhajmbjkdcmajg'],
        ['adobe-acrobat-pdf-edit-co', 'efaidnbmnnnibpcajpcglclefindmkaj'],
      ];
      const evidence: unknown[] = [];
      const failedTasks: string[] = [];
      for (const [slug, id] of targets) {
        if (process.env.SAPIFORTIS_TEST_ADOBE_ONLY === '1' && !slug.startsWith('adobe-')) continue;
        const listing = slug.startsWith('adobe-') ? 'adobe-acrobat-verktyg-f%C3%B6r' : slug;
        const url = `https://chromewebstore.google.com/detail/${listing}/${id}`;
        const wiki = 'https://en.wikipedia.org/wiki/List_of_sovereign_states';
        const wikiStyle = (): Promise<{ radius: string; token: string } | undefined> => content(`(() => {
          const table = document.querySelector('table.wikitable');
          if (!table?.getClientRects().length || table.rows.length < 100) return;
          return { radius: getComputedStyle(table).borderTopLeftRadius,
            token: getComputedStyle(document.documentElement).getPropertyValue('--bw-radius-md').trim() };
        })()`);
        const readWiki = async () => {
          await call('browser.navigate', { url: wiki });
          return eventually(wikiStyle, value => Boolean(value), 'visible Wikipedia table', 300);
        };
        const baseline = slug.startsWith('wikipedia-') ? await readWiki() : undefined;
        if (baseline) {
          await call('browser.navigate', { url: new URL('/one', site).href });
          await waitForPage('Fixture one');
        }
        const selection = await call('extensions.install', { source: 'store', url }) as ExtensionState;
        assert.equal(selection.id, id);
        assert.equal(selection.publisher, true);
        assert.match(selection.packageHash ?? '', /^[a-f\d]{64}$/u);
        assert.equal(selection.loadable, true);
        assert.equal(Boolean(platform.context(shell).session.extensions.getExtension(id)), false);
        await call('extensions.permission', { id, mode: 'all-sites', token: selection.token });
        const partition: Session = platform.context(shell).session;
        assert.equal(partition.extensions.getExtension(id)?.version, selection.version);
        assert.equal((await row(id))?.running, true);
        const originalTab = (await state()).activeId;
        let task: unknown = { status: 'installed', namedTask: 'not tested' };
        try {
          if (baseline) {
            await readWiki();
            const styled = await eventually(wikiStyle, value => value?.token === '10px' && value.radius === value.token,
              'Wikimedia style applied');
            assert.ok(styled);
            assert.notEqual(baseline.radius, styled.radius);
            task = { baseline, styled, passed: true };
            await call('browser.navigate', { url: new URL('/one', site).href });
            await waitForPage('Fixture one');
          } else if (slug === 'google-translate') {
            await call('extensions.open', { id, surface: 'popup' });
            await eventually(() => page()?.getURL(), (url) => !!url?.startsWith(`chrome-extension://${id}/`), 'Official Google popup');
            const tabsId = await content('chrome.tabs.getCurrent().then(tab => tab?.id)');
            assert.equal(tabsId, page()?.id);
            await content('chrome.storage.local.set({ gtxTargetLang: "tr" })');
            await call('browser.close', { id: (await state()).activeId });
            await call('browser.select', { id: originalTab });
            await waitForPage('Fixture one');
            const menuLabel = await translateSelection(page()!, window);
            const opened = await eventually(async () => (await state()).tabs.find((tab) => tab.url.startsWith('https://translate.google.com/')),
              Boolean, 'Google Translate opened its real translation site via the menu');
            const translationUrl = new URL(opened!.url);
            const turkish = translationUrl.hash.startsWith('#auto/tr/') || translationUrl.searchParams.get('tl') === 'tr';
            assert.equal(turkish, true, 'The publisher extension selected Turkish');
            assert.match(decodeURIComponent(translationUrl.href), /Hello[ +]world/u);
            const deadline = Date.now() + 16000;
            let translation: string | undefined;
            while (!translation && Date.now() < deadline) {
              try {
                translation = await content(`(() => {
                  if (location.hostname !== 'translate.google.com') return;
                  const visible = element => element.getClientRects().length > 0;
                  const source = [...document.querySelectorAll('textarea, [contenteditable="true"]')].some(element =>
                    visible(element) && (element.value ?? element.innerText ?? '').trim() === 'Hello world');
                  if (!source) return;
                  return [...document.querySelectorAll('[aria-live], [data-result-index], [jsname="W297wb"]')]
                    .filter(visible).map(element => (element.innerText ?? element.textContent ?? '').trim())
                    .find(output => /^(?:merhaba|selam)\\s+dünya[.!]?$/iu.test(output));
                })()`);
              } catch { /* The translator may still be loading. */ }
              if (!translation) await wait(300);
            }
            task = { menuLabel, tabsGetCurrent: tabsId, turkish, translation, rendered: Boolean(translation), passed: Boolean(translation) };
          } else if (slug === 'chatgpt') {
            const wiki = 'https://sv.wikipedia.org/wiki/Portal:Huvudsida';
            const panelUrl = `chrome-extension://${id}/codex-work-sidepanel.html`;
            const visiblePanel = () => window.contentView.children.find((view): view is WebContentsView =>
              view instanceof WebContentsView && view.getVisible() && view.webContents.getURL() === panelUrl);
            await call('browser.navigate', { url: wiki });
            await eventually(() => page()?.getTitle(), (title) => Boolean(title?.includes('Wikipedia')), 'Swedish Wikipedia');
            await call('extensions.open', { id, surface: 'sidebar' });
            const wikiPanel = await eventually(visiblePanel, Boolean, 'ChatGPT opened via the normal Extensions Manager action');
            const login = await eventually(() => wikiPanel!.webContents.mainFrame.framesInSubtree
              .some((frame) => !frame.isDestroyed() && frame.url.startsWith('https://chatgpt.com/') &&
                new URL(frame.url).pathname === '/auth/login'), Boolean, 'Publisher iframe reaches ChatGPT sign-in', 400);
            assert.equal(login, true);
            task = { panelOpened: true, authenticatedTask: 'not tested', anonymousLogin: '/auth/login', wiki };
            await call('extensions.closeSidePanel');
            await eventually(() => !visiblePanel(), Boolean, 'Browser-side close hides ChatGPT');
            await call('extensions.open', { id, surface: 'sidebar' });
            const panel = await eventually(visiblePanel, Boolean, 'Publisher panel reopens after the browser-side close');
            task = { ...task as Record<string, unknown>, panelReopened: true };
            const title = await panel!.webContents.executeJavaScript('document.title');
            const api = await panel!.webContents.executeJavaScript('typeof chrome.sidePanel?.open');
            assert.equal(title, 'ChatGPT');
            assert.equal(api, 'function');
            assert.match(page()?.getTitle() ?? '', /Wikipedia/u);
            task = { ...task as Record<string, unknown>, title, panelUrl: panel!.webContents.getURL(), api, activePage: page()?.getTitle(),
              panelOpened: true, accountTask: 'not verified in credential-free fixture' };
            const extensionCall = (source: string) => panel!.webContents.executeJavaScript(source);
            const selectable = await extensionCall(
              `chrome.tabs.query({ active: true, currentWindow: true, windowId: ${window.id} })`) as
              { id: number; url: string; title: string; windowId: number }[];
            assert.deepEqual(selectable.map(({ id, url, windowId }) => ({ id, url, windowId })),
              [{ id: page()?.id, url: wiki, windowId: window.id }]);
            assert.match(selectable[0].title, /Wikipedia/u);
            task = { ...task as Record<string, unknown>, selectableWikipediaTab: true };
            const libraryResult = await extensionCall(`(async () => {
              const history = await chrome.history.search({ text: 'Fixture one', startTime: 0 });
              const tree = await chrome.bookmarks.getTree();
              const [bookmark] = await chrome.bookmarks.get(${JSON.stringify(fixtureBookmark?.id)});
              return { foundHistory: history.some(item => item.url === ${JSON.stringify(new URL('/one', site).href)}),
                foundTree: tree.some(root => root.children.some(node => node.id === bookmark.id)),
                bookmark: bookmark.title };
            })()`);
            assert.equal(libraryResult.foundHistory, true);
            assert.equal(libraryResult.foundTree, true);
            assert.equal(libraryResult.bookmark, 'Extension fixture bookmark');
            const target = await extensionCall('chrome.debugger.getTargets().then(list => list.find(item => item.type === "page"))');
            assert.equal(target?.tabId, page()?.id);
            const targetData = JSON.stringify({ tabId: target.tabId });
            debuggerConsent = 0;
            assert.match(await extensionCall(`chrome.debugger.attach(${targetData}, '1.3').then(() => '', error => error.message)`),
              /not authorized/u);
            debuggerConsent = 1;
            const debuggerResult = await extensionCall(`(async () => {
              const target = ${targetData};
              await chrome.debugger.attach(target, '1.3');
              const tree = await chrome.debugger.sendCommand(target, 'Accessibility.getFullAXTree', {});
              const snapshot = await chrome.debugger.sendCommand(target, 'DOMSnapshot.captureSnapshot', { computedStyles: [] });
              const rejectsMutation = await chrome.debugger.sendCommand(target, 'Page.navigate', {}).then(() => false, () => true);
              self.fixtureDebugDetach = false;
              chrome.debugger.onDetach.addListener(() => { self.fixtureDebugDetach = true; });
              return { accessibility: tree.nodes.some(node => typeof node.name?.value === 'string' && node.name.value.includes('Wikipedia')),
                snapshot: snapshot.strings.some(value => value.includes('Wikipedia')), rejectsMutation };
            })()`);
            assert.deepEqual(debuggerResult, { accessibility: true, snapshot: true, rejectsMutation: true });
            await call('browser.navigate', { url: new URL('/two', site).href });
            await waitForPage('Fixture two');
            assert.equal(page()?.debugger.isAttached(), false);
            if (!panel!.webContents.isDestroyed()) {
              await eventually(() => extensionCall('self.fixtureDebugDetach').catch(() => panel!.webContents.isDestroyed()),
                Boolean, 'Navigation revokes the extension debugger');
            }
            task = { ...task as Record<string, unknown>, libraryResult, debuggerResult, detachedOnNavigation: true, passed: true };
            await call('extensions.closeSidePanel');
          } else if (slug === 'adobe-acrobat-pdf-edit-co') {
            const pdf = await runAcrobatAcceptance({
              session: partition, activeContents: page, navigate: (url) => call('browser.navigate', { url }),
              pdfUrl: new URL('/fixture.pdf', site).href, linkUrl: new URL('/open-linked', site).href, expectedId: id,
            });
            task = pdf;
            await call('extensions.open', { id, surface: 'options' });
            await eventually(() => page()?.getURL(), value => value === `chrome-extension://${id}/browser/js/options.html`, 'Acrobat settings');
            const settings = await eventually(() => content(`document.body?.innerText.trim().slice(0,160)`), Boolean, 'Acrobat settings text');
            assert.ok(typeof settings === 'string' && /Acrobat/i.test(settings));
            task = { ...pdf, settings };
            await call('browser.close', { id: (await state()).activeId });
          }
        } catch (error) {
          task = { ...task as Record<string, unknown>, passed: false, error: error instanceof Error ? error.message : String(error) };
        }
        await call('extensions.permission', { id, mode: 'off' });
        assert.equal((await row(id))?.running, false);
        if ((task as { passed?: boolean }).passed !== true) failedTasks.push(id);
        evidence.push({ id, version: selection.version, sha256: selection.packageHash, publisher: selection.publisher,
          activation: 'verified publisher identity', task });
        console.log(JSON.stringify({ phase: 'store-extension', result: evidence.at(-1) }));
      }
      console.log(JSON.stringify({ phase, electron: process.versions.electron, chrome: process.versions.chrome, evidence, failedTasks }));
      assert.deepEqual(failedTasks, [], 'Publisher tasks that did not pass');
      return;
    }

    if (phase === 'restart') {
      const { disabled, enabled } = JSON.parse(await readFile(join(root, 'expected.json'), 'utf8'));
      assert.equal((await row(disabled))?.mode, 'off');
      assert.equal((await row(disabled))?.running, false);
      assert.equal((await row(enabled))?.mode, 'all-sites');
      assert.equal((await row(enabled))?.running, true);
      assert.ok((await state()).tabs.some((tab) => tab.url.includes('/two')));
      await call('browser.navigate', { url: new URL('/one', site).href });
      await waitForPage('Fixture one');
      assert.equal(await eventually(mark, (marker) => marker === 'zip-enabled', 'enabled extension injects after restart'), 'zip-enabled');
      assert.equal(await content('document.body.dataset.oldMarker ?? "absent"'), 'absent');
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
      await call('extensions.remove', { id: disabled });
      assert.equal(await row(disabled), undefined);
      console.log(JSON.stringify({ phase, versions: process.versions,
        checks: ['selected startup profile and workspace survive restart', 'disabled extension stays off', 'enabled extension injects', 'tabs restore', 'disable row removal'] }));
      return;
    }

    assert.equal(await shell.executeJavaScript('window.sapifortisFixture'), 'trusted-preload');
    await waitForPage('Fixture one');
    const initialTab = (await state()).activeId;
    const testSession = session.fromPartition('device-test-only');
    const deviceURL = 'https://devices.sapifortis.invalid/';
    assert.ok(app.commandLine.hasSwitch('use-fake-device-for-media-stream'));
    testSession.protocol.handle('https', req=>new Response(req.url===deviceURL ? devicePage : '',{headers:{'Content-Type':'text/html; charset=utf-8'}}));
    const testView = new WebContentsView({webPreferences:{session:testSession,offscreen:true,sandbox:true,contextIsolation:true}});
    const device = testView.webContents;
    const signals:string[][]=[];
    testSession.setPermissionCheckHandler(()=>false);
    testSession.setPermissionRequestHandler((wc,key,reply,details)=>{
      const media = 'mediaTypes' in details ? details.mediaTypes ?? [] : [];
      if (key==='media') signals.push(media);
      reply(wc===device && key==='media' && details.isMainFrame && wc.getURL()===deviceURL && media.length===1);
    });
    try {
      await device.loadURL(deviceURL);
      for(const kind of ['audio','video']) {
        await device.executeJavaScript("document.getElementById("+JSON.stringify(kind)+").click()",true);
        await eventually(()=>device.executeJavaScript("stream?.active || statusLine.textContent"),v=>v===true,'fake '+kind+' capture');
        assert.deepEqual(signals.at(-1),[kind]);
        assert.equal(await device.executeJavaScript("(()=>{const tracks=stream.getTracks();stop();return tracks.every(track=>track.readyState==='ended')})()"),true);
      }
    } finally {
      device.close({waitForBeforeUnload:false});
      testSession.protocol.unhandle('https');
    }
    const primary = page()!;
    const dnsSetting = async (value:string) => {
      const report=await call('browser.security',{op:'dns',value}) as {dns:string};
      assert.equal(report.dns,value);
    };
    await dnsSetting('quad9');
    await dnsSetting('system');
    await dnsSetting('automatic');
    const scope = {id:initialTab,origin:new URL(site).origin};
    const embedded = site.origin.replace('127.0.0.1','localhost');
    await call('browser.security',{...scope,op:'rule',key:'cookies',value:'block'});
    await primary.executeJavaScript("fetch("+JSON.stringify(embedded+'/cookie-check')+",{mode:'no-cors',credentials:'include'}).then(()=>true)");
    const privacy=await call('browser.security',{op:'read'}) as {embedded:string[]};
    assert.ok(privacy.embedded.includes(embedded));
    assert.equal((await primary.session.cookies.get({name:'embedded'})).length,0);
    await call('browser.security',{...scope,op:'cookiePass',embedded});
    await primary.executeJavaScript("fetch("+JSON.stringify(embedded+'/cookie-check')+",{mode:'no-cors',credentials:'include'}).then(()=>true)");
    assert.equal((await primary.session.cookies.get({name:'embedded'})).length,1);
    await call('browser.security',{...scope,op:'reset',site:scope.origin});
    const previousVisits = visits.length;
    await primary.executeJavaScript("localStorage.setItem('check','normal'); document.cookie='check=normal; Path=/'");
    for (let index=0; index<2; index++) {
      await call('browser.isolate');
      const id=(await state()).activeId;
      await call('browser.navigate',{url:site.origin+'/separate'});
      const isolated=await eventually(()=>webContents.getAllWebContents().find(w=>!w.isDestroyed() && w.getURL()===site.origin+'/separate' && !w.isLoading() && w.getTitle()==='Fixture one'),
        value=>!!value,'isolated contents');
      assert.ok(isolated && !isolated.session.isPersistent());
      assert.notEqual(isolated.session,primary.session);
      assert.equal(page(),undefined,'No autofill access to isolated pages');
      assert.deepEqual(await isolated.executeJavaScript("[localStorage.getItem('check'),document.cookie]"),[null,'']);
      await isolated.executeJavaScript("localStorage.setItem('check','private'); document.cookie='check=private; Path=/'");
      await call('browser.close',{id});
      await eventually(()=>isolated.isDestroyed(),Boolean,'isolated contents released');
    }
    assert.equal(visits.length,previousVisits);
    assert.deepEqual(await primary.executeJavaScript("[localStorage.getItem('check'),document.cookie]"),['normal','check=normal']);
    const listingUrl = 'https://chromewebstore.google.com/detail/google-translate/aapbdbdomjkkjkaonfhkkikfgjllcleb';
    const listingTab = await call('extensions.store', { url: listingUrl }) as { id: string; capability: string };
    const listingState = await state();
    assert.equal(listingTab.capability, 'listing-only');
    assert.notEqual(listingTab.id, initialTab);
    assert.equal(listingState.activeId, listingTab.id);
    assert.equal(listingState.url, listingUrl);
    assert.equal(page()?.session, platform.context(shell).session);
    assert.deepEqual(await extensions(), []);
    await call('browser.close', { id: listingTab.id });
    assert.equal((await state()).activeId, initialTab);
    await waitForPage('Fixture one');
    assert.equal(await content('typeof window.sapifortisFixture + " " + typeof require'), 'undefined undefined');
    assert.equal(platform.owns(page()!), false);
    await assert.rejects(() => platform.handle(page()!, 'browser.state'), /owning shell/u);
    const website = page()!;
    const websiteId = (await state()).activeId;
    const childView = (contentsId: number) => window.contentView.children.find(
      (view) => view instanceof WebContentsView && view.webContents.id === contentsId,
    );
    const shellView = childView(shell.id);
    const websiteView = childView(website.id);
    assert.ok(shellView && websiteView);
    const websiteBounds = websiteView.getBounds();
    assert.ok(websiteBounds.width > 0 && websiteBounds.height > 0);
    assert.equal(window.contentView.children[0], shellView);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, false);
    await assert.rejects(() => platform.handle(website, 'browser.viewport', { ...viewport, overlay: true }), /owning shell/u);
    await call('browser.viewport', { ...viewport, overlay: true });
    assert.equal(window.contentView.children.at(-1), shellView);
    assert.deepEqual(websiteView.getBounds(), websiteBounds);
    assert.equal(websiteView.getVisible(), true);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, true);
    await assert.rejects(() => call('browser.viewport', { ...viewport, overlay: 'true' }), /Invalid chrome overlay/u);
    await assert.rejects(() => call('browser.viewport', { ...viewport, splitRatio: 7501 }), /Invalid split ratio/u);
    await assert.rejects(() => call('browser.viewport', { ...viewport, extensionWidth: -1 }), /Invalid extension width/u);
    assert.equal((await state()).chromeOverlay, true);
    if (hiddenTestWindow) {
      const completed = await website.executeJavaScript(`Promise.race([
        document.querySelector('article').requestFullscreen().then(() => document.fullscreenElement?.tagName),
        new Promise(resolve => setTimeout(() => resolve('timed out'), 1500)),
      ])`, true);
      assert.equal(completed, 'ARTICLE');
      assert.equal((await state()).htmlFullscreen, true);
      assert.equal((await state()).chromeOverlay, false);
      assert.equal(window.contentView.children[0], shellView);
      assert.equal(websiteView.getVisible(), true);
      assert.equal(window.isVisible(), false);
      assert.equal(window.isFullScreen(), false);
      await content('document.exitFullscreen()');
      await eventually(state, (value) => !value.htmlFullscreen, 'HTML fullscreen exits');
      assert.equal((await state()).chromeOverlay, true);
      assert.equal(window.contentView.children.at(-1), shellView);
    }
    await call('browser.viewport', viewport);
    assert.equal(window.contentView.children[0], shellView);
    assert.deepEqual(websiteView.getBounds(), websiteBounds);
    assert.equal(websiteView.getVisible(), true);
    assert.equal((await state()).pageVisible, true);
    assert.equal((await state()).chromeOverlay, false);
    const openWebsiteTools = website.openDevTools;
    const openShellTools = shell.openDevTools;
    const toolCalls: { contentsId: number; mode?: string }[] = [];
    const handledShortcuts: string[] = [];
    assert.equal(window.isMenuBarVisible(), false);
    website.openDevTools = (options) => { toolCalls.push({ contentsId: website.id, mode: options?.mode }); };
    shell.openDevTools = (options) => { toolCalls.push({ contentsId: shell.id, mode: options?.mode }); };
    try {
      await call('browser.tabAction', { id: websiteId, action: 'devtools' });
      website.emit('before-input-event', { preventDefault: () => handledShortcuts.push('F12') },
        { type: 'keyDown', key: 'F12', control: false, alt: false, shift: false, meta: false, isAutoRepeat: false });
      shell.emit('before-input-event', { preventDefault: () => handledShortcuts.push('Ctrl+Shift+I') },
        { type: 'keyDown', key: 'I', control: true, alt: false, shift: true, meta: false, isAutoRepeat: false });
      const home = await call('browser.open') as BrowserState;
      await call('browser.tabAction', { id: home.activeId, action: 'devtools' });
      await call('browser.tabAction', { id: websiteId, action: 'devtools' });
      await call('browser.close', { id: home.activeId });
      assert.deepEqual(handledShortcuts, ['F12', 'Ctrl+Shift+I']);
      assert.equal(toolCalls.length, 3);
      assert.ok(toolCalls.every((target) => target.contentsId === website.id && target.mode === 'detach'));
    } finally {
      website.openDevTools = openWebsiteTools;
      shell.openDevTools = openShellTools;
    }
    const devToolsDispatch = { calls: toolCalls, handledShortcuts,
      websiteContentsId: website.id, shellContentsId: shell.id, menuBarVisible: window.isMenuBarVisible() };
    assert.equal(await content('document.querySelector("article p").textContent'), 'Recognizable text for Reader and Find.');
    const article = await call('browser.reader') as { html: string; text: string };
    assert.match(article.html, /Recognizable text/u);
    assert.doesNotMatch(article.text, /private form value/u);
    await call('browser.find', { text: 'Recognizable' });
    await eventually(state, (value) => value.findResult?.matches === 1, 'Chromium find result');
    await call('browser.navigate', { url: new URL('/two', site).href });
    await waitForPage('Fixture two');
    await call('browser.back');
    await waitForPage('Fixture one');
    await call('browser.forward');
    await waitForPage('Fixture two');
    const initialId = (await state()).activeId;
    const second = await call('browser.open', { url: new URL('/one', site).href, background: true }) as BrowserState;
    const splitId = second.tabs.find((entry) => entry.id !== initialId)!.id;
    await call('browser.tabAction', { id: splitId, action: 'group', group: 'Fixture group' });
    await call('browser.tabAction', { action: 'vertical' });
    await call('browser.viewport', { ...viewport, overlay: true });
    await call('browser.tabAction', { id: splitId, action: 'split' });
    assert.equal(window.contentView.children.length, 3);
    assert.equal(window.contentView.children.at(-1), shellView);
    assert.equal((await state()).pageVisible, true);
    await call('browser.viewport', { ...viewport, overlay: false });
    assert.equal((await state()).splitId, splitId);
    assert.equal((await state()).vertical, true);
    await call('browser.tabAction', { id: initialId, action: 'mute' });
    assert.equal(page()?.isAudioMuted(), true);

    let selection = '';
    let response = 1;
    // Replace only the fixture's picker/confirmation. The production code still loads Electron extensions.
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selection], bookmarks: [] });
    dialog.showMessageBox = async () => ({ response, checkboxChecked: false });
    const base = { manifest_version: 3, name: 'Sapifortis Fixture Marker', version: '1.0.0',
      permissions: ['storage', 'tabs', 'contextMenus', 'sidePanel', 'nativeMessaging'], host_permissions: ['http://127.0.0.1/*'],
      commands: { 'fixture-command': { description: 'Record a user-selected extension command' } },
      background: { service_worker: 'worker.js' }, action: { default_popup: 'popup.html' },
      side_panel: { default_path: 'popup.html' },
      content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['marker.js'], css: ['marker.css'] }] };
    const signer = developerSigner();
    const folder = join(root, 'extension-fixture');
    const files = (manifest: Record<string, unknown>, marker: string): [string, Buffer][] => [
      ['manifest.json', Buffer.from(JSON.stringify(manifest))],
      ['marker.js', Buffer.from(marker === 'zip-enabled'
        ? `document.body.dataset.sapifortisMarker = ${JSON.stringify(marker)};`
        : `document.body.dataset.oldMarker = ${JSON.stringify(marker)};`)],
      ['marker.css', Buffer.from('body { --sapifortis-fixture-style: active; }')],
      ['worker.js', Buffer.from(`
        const activity = { navigation: [], downloads: [], excluded: [], commands: [] };
        chrome.webNavigation?.onCommitted.addListener((details) => activity.navigation.push(details), {
          url: [{ hostEquals: '127.0.0.1' }],
        });
        chrome.webNavigation?.onCommitted.addListener((details) => activity.excluded.push(details), {
          url: [{ hostEquals: 'different.test' }],
        });
        chrome.downloads?.onCreated.addListener((event) => activity.downloads.push(event));
        chrome.downloads?.onChanged.addListener((event) => activity.downloads.push(event));
        chrome.commands.onCommand.addListener((name, tab) => activity.commands.push({ name, tabId: tab.id }));
        chrome.runtime.onMessage.addListener((message, _sender, reply) => reply(message === 'browser-events' ? activity : 'fixture-worker-replied'));
      `)],
      ['popup.html', Buffer.from('<!doctype html><title>Extension action fixture</title><p>Authorized extension action.</p>')],
    ];
    await mkdir(folder, { recursive: true });
    for (const [name, bytes] of files({ ...base, permissions: [...base.permissions, 'webNavigation', 'downloads'], key: signer.key }, 'folder-enabled')) {
      await writeFile(join(folder, name), bytes);
    }
    selection = folder;
    const candidate = await call('extensions.install', { source: 'folder' }) as ExtensionState;
    assert.equal(candidate.loadable, true);
    assert.ok(candidate.compatibility);
    assert.equal(candidate.compatibility.target.chromium, process.versions.chrome);
    assert.ok(candidate.compatibility.permissions.requiredHosts.includes('http://127.0.0.1/*'));
    assert.ok(candidate.compatibility.requirements.some(({ id, status }) => id === 'contextMenus' && status === 'adapter-partial'));
    assert.ok(candidate.compatibility.requirements.some(({ id, evidence }) => id === 'runtime.onMessage' && evidence === 'source'));
    await call('extensions.permission', { id: candidate.id, mode: 'all-sites', token: candidate.token });
    assert.equal((await row(candidate.id))?.running, true);
    assert.deepEqual((await row(candidate.id))?.compatibility, candidate.compatibility);
    await call('browser.reload');
    await eventually(() => content('document.body?.dataset.oldMarker'), (marker) => marker === 'folder-enabled', 'Folder extension content script');
    assert.equal(await content('getComputedStyle(document.body).getPropertyValue("--sapifortis-fixture-style").trim()'), 'active');
    const downloadSource = page();
    assert.ok(downloadSource);
    await assert.rejects(call('extensions.command', { id: candidate.id, name: 'undeclared' }), /available extension command/);
    await call('extensions.command', { id: candidate.id, name: 'fixture-command' });
    const fixtureSession = platform.context(shell).session;
    await call('extensions.open', { id: candidate.id, surface: 'popup' });
    await waitForPage('Extension action fixture');
    const worker = await content('chrome.runtime.sendMessage("fixture-ping")');
    assert.equal(worker, 'fixture-worker-replied');
    const currentWindow = await content('chrome.windows.getCurrent()') as { id: number };
    assert.equal(currentWindow.id, window.id);
    const visibleWindows = await content('chrome.windows.getAll({ windowTypes: ["normal"] })') as { id: number }[];
    assert.ok(visibleWindows.some(({ id }) => id === window.id));
    const ownedTab = { id: downloadSource.id, windowId: window.id, url: downloadSource.getURL(), title: downloadSource.getTitle() };
    const tabFields = '({ id, windowId, url, title }) => ({ id, windowId, url, title })';
    const getTab = await content(`chrome.tabs.get(${downloadSource.id}).then(${tabFields})`);
    assert.deepEqual(getTab, ownedTab);
    const byWindow = await content(`chrome.tabs.query({windowId:-2,url:"http://127.0.0.1/*",title:"Fixture *"}).then(tabs=>tabs.map(${tabFields}))`) as
      (typeof ownedTab)[];
    assert.ok(byWindow.length >= 2 && byWindow.every(({ windowId }) => windowId === window.id));
    assert.deepEqual(byWindow.find(({ id }) => id === ownedTab.id), ownedTab);
    const populated = await content(`chrome.windows.getAll({populate:true,windowTypes:["normal"]}).then(rows=>rows.flatMap(row=>row.tabs.map(${tabFields})))`);
    assert.ok(populated.some((tab: typeof ownedTab) => tab.id === ownedTab.id && tab.url === ownedTab.url && tab.windowId === window.id));
    const eventUrl = new URL('/one?extension-event=1', site).href;
    await downloadSource.loadURL(eventUrl);
    const frame = await content(`chrome.webNavigation.getFrame({tabId: ${downloadSource.id}, frameId: 0})`) as { documentId: string; url: string };
    assert.equal(frame.url, eventUrl);
    fixtureSession.once('will-download', (_event, item) => item.setSavePath(join(root, 'compat-fixture.txt')));
    downloadSource.downloadURL(new URL('/fixture-download?private-parameter=1', site).href);
    type Activity = {
      navigation: { tabId: number; documentId: string; url: string }[];
      downloads: { id: number; url?: string; filename?: string; state: string | { current: string } }[];
      excluded: unknown[];
      commands: { name: string; tabId: number }[];
    };
    const activity = await eventually(() => content('chrome.runtime.sendMessage("browser-events")') as Promise<Activity>,
      (value) => value?.navigation.some(({ url, documentId }) => url === eventUrl && documentId === frame.documentId) &&
        value.downloads.some(({ state }) => typeof state === 'object' && state.current === 'complete'), 'Extension navigation and download events');
    assert.equal(activity.excluded.length, 0);
    assert.deepEqual(activity.commands, [{ name: 'fixture-command', tabId: downloadSource.id }]);
    const created = activity.downloads.find(({ state }) => state === 'in_progress');
    assert.equal(created?.url, new URL('/fixture-download', site).href);
    assert.equal(created?.filename, 'fixture.txt');
    assert.ok(activity.downloads.some(({ id, state }) => id === created?.id && typeof state === 'object' && state.current === 'complete'));
    const apiProbe = await content(`({ contextMenusCreate: typeof chrome.contextMenus?.create,
      sidePanelOpen: typeof chrome.sidePanel?.open, tabsGetCurrent: typeof chrome.tabs?.getCurrent,
      connectNative: typeof chrome.runtime?.connectNative, storageLocal: typeof chrome.storage?.local?.get,
      runtimeSendMessage: typeof chrome.runtime?.sendMessage })`);
    assert.equal(apiProbe.storageLocal, 'function');
    assert.equal(apiProbe.contextMenusCreate, 'function');
    assert.equal(apiProbe.sidePanelOpen, 'function');
    assert.equal(apiProbe.tabsGetCurrent, 'function');
    assert.equal(await content('chrome.tabs.getCurrent().then(tab => tab?.id)'), page()?.id);
    await content('chrome.contextMenus.create({ id: "fixture-menu", title: "Fixture menu" })');
    await content('chrome.contextMenus.update("fixture-menu", { title: "Updated fixture menu" })');
    await content('chrome.contextMenus.remove("fixture-menu")');
    await content('chrome.contextMenus.removeAll()');
    const actionId = (await state()).activeId;
    await call('browser.close', { id: actionId });
    await call('browser.select', { id: initialId });
    assert.equal(await content('typeof globalThis.__sapifortisExtensionCompat'), 'undefined');
    await call('extensions.open', { id: candidate.id, surface: 'sidebar' });
    assert.ok(window.contentView.children.some((view) => view instanceof WebContentsView &&
      view.webContents !== page() && view.getVisible() && view.getBounds().x > 0));
    await call('extensions.closeSidePanel');
    await verifySidePanels(root);

    const update = { ...base, key: signer.key, version: '2.0.0', host_permissions: ['http://127.0.0.1/*', 'https://example.com/*'] };
    selection = join(root, 'developer.crx');
    await writeFile(selection, signer.package(zipFixture(files(update, 'crx-enabled'))));
    let signed = await call('extensions.install', { source: 'crx' }) as ExtensionState;
    assert.equal(signed.id, candidate.id);
    assert.ok(signed.scopeExpansion?.some((item) => item.includes('example.com')));
    assert.ok(signed.compatibility?.permissions.requiredHosts.includes('https://example.com/*'));
    response = 0;
    await call('extensions.permission', { id: signed.id, mode: 'all-sites', token: signed.token });
    assert.equal((await row(candidate.id))?.running, true);
    assert.equal(platform.context(shell).session.extensions.getExtension(candidate.id)?.version, '1.0.0');
    response = 1;
    signed = await call('extensions.install', { source: 'crx' }) as ExtensionState;
    await call('extensions.permission', { id: signed.id, mode: 'all-sites', token: signed.token });
    assert.equal(platform.context(shell).session.extensions.getExtension(candidate.id)?.version, '2.0.0');
    await call('extensions.permission', { id: candidate.id, mode: 'off' });
    assert.equal((await row(candidate.id))?.running, false);
    await eventually(() => Object.values(platform.context(shell).session.serviceWorkers.getAllRunning())
      .some((worker) => worker.scope.startsWith(`chrome-extension://${candidate.id}/`)),
    (running) => !running, 'Off removes live extension worker');

    selection = join(root, 'wrapped.zip');
    const zip = zipFixture(files({ ...base, name: 'Sapifortis ZIP Marker' }, 'zip-enabled')
      .map(([name, bytes]) => [`wrapper/${name}`, bytes]));
    await writeFile(selection, zip);
    const zipCandidate = await call('extensions.install', { source: 'zip' }) as ExtensionState;
    assert.ok(zipCandidate.compatibility?.scan.available);
    await call('extensions.permission', { id: zipCandidate.id, mode: 'all-sites', token: zipCandidate.token });
    assert.equal((await row(zipCandidate.id))?.running, true);
    await call('browser.navigate', { url: new URL('/one', site).href });
    await waitForPage('Fixture one');
    assert.equal(await eventually(mark, (value) => value === 'zip-enabled', 'wrapped ZIP content script'), 'zip-enabled');
    assert.equal(await content('document.body.dataset.oldMarker ?? "absent"'), 'absent');

    const privateWindow = await platform.openWindow({ privateMode: true, url: new URL('/two?fixture-private=1', site).href });
    const privateShell = webContents.getAllWebContents().find((contents) => platform.owns(contents) && contents !== shell);
    assert.ok(privateShell);
    assert.equal(platform.context(privateShell).session.isPersistent(), false);
    assert.deepEqual(await platform.handle(privateShell, 'extensions.list'), []);
    await eventually(() => platform.context(privateShell).activeContents?.getTitle(), (value) => value === 'Fixture two', 'private loaded');
    assert.equal(await platform.context(privateShell).activeContents!.executeJavaScript('document.body.dataset.sapifortisMarker ?? "absent"'), 'absent');
    assert.ok(visits.every(({ profileId, url }) => profileId === 'default' && !url.includes('fixture-private')));
    privateWindow.close();
    const workspace = await call('browser.workspaces.create', { label: 'Fixture isolated', isolated: true }) as { activeId: string };
    assert.notEqual(platform.context(shell).profileId, 'default');
    assert.deepEqual(await extensions(), []);
    await call('browser.workspaces.switch', { id: 'personal' });
    assert.equal(platform.context(shell).profileId, 'default');
    assert.equal((await state()).tabs.length, 2);
    await call('browser.open', { url: new URL('/two', site).href, background: true });
    await call('browser.workspaces.remove', { id: workspace.activeId });
    await call('browser.profiles.create', { label: 'Fixture browser profile', color: 'violet' });
    const profileShell = webContents.getAllWebContents().find((contents) => platform.owns(contents) &&
      platform.context(contents).profileId !== 'default');
    assert.ok(profileShell);
    const profile = platform.context(profileShell);
    await assert.rejects(call('browser.profiles.archive', { id: profile.profileId }), /Close the profile windows/u);
    assert.equal(platform.context(shell).profileId, 'default');
    assert.notEqual(profile.session, platform.context(shell).session);
    assert.equal(profile.session.isPersistent(), true);
    await platform.handle(profileShell, 'browser.navigate', { url: new URL('/two?profile=separate', site).href });
    await eventually(() => platform.context(profileShell).activeContents?.getTitle(), value => value === 'Fixture two', 'profile page');
    await platform.handle(profileShell, 'browser.profiles.rename', { id: profile.profileId, label: 'Renamed browser profile' });
    const firstProfileShellId = profileShell.id;
    profile.window.close();
    await call('browser.profiles.open', { id: profile.profileId });
    const reopenedProfile = webContents.getAllWebContents().find((contents) => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId);
    assert.ok(reopenedProfile && reopenedProfile.id !== firstProfileShellId);
    assert.equal(platform.context(reopenedProfile).session, profile.session);
    const profileState = await platform.handle(reopenedProfile, 'browser.state') as {
      url: string; profiles: { id: string; label: string; color: string }[];
    };
    assert.equal(profileState.url, new URL('/two', site).href);
    assert.equal(profileState.profiles.find(({ id }) => id === profile.profileId)?.label, 'Renamed browser profile');
    assert.equal(profileState.profiles.find(({ id }) => id === profile.profileId)?.color, 'violet');
    await call('browser.profiles.open', { id: profile.profileId });
    assert.equal(webContents.getAllWebContents().filter((contents) => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId).length, 1);
    const arrangement = await platform.handle(reopenedProfile, 'browser.workspaces.create',
      { label: 'Second profile workspace' }) as { workspaces: { profileId: string }[] };
    assert.equal(platform.context(reopenedProfile).profileId, profile.profileId);
    assert.deepEqual(arrangement.workspaces.map(({ profileId }) => profileId), [profile.profileId, profile.profileId]);
    assert.ok((await call('browser.workspaces.list') as { workspaces: { profileId: string }[] })
      .workspaces.every(({ profileId }) => profileId === 'default'));
    const chosenWorkspace = (await platform.handle(reopenedProfile, 'browser.state') as { workspaceId: string }).workspaceId;
    platform.context(reopenedProfile).window.close();
    await call('browser.profiles.startup', { id: profile.profileId });
    await call('browser.profiles.archive', { id: profile.profileId });
    await assert.rejects(call('browser.profiles.open', { id: profile.profileId }), /Restore this profile/u);
    const profileRows = (await call('browser.state') as { profiles: { id: string; archived: boolean; startup: boolean }[] }).profiles;
    assert.equal(profileRows.find(({ id }) => id === profile.profileId)?.archived, true);
    assert.ok(profileRows.every(({ startup }) => !startup));
    await call('browser.profiles.restore', { id: profile.profileId });
    await call('browser.profiles.open', { id: profile.profileId });
    const restoredProfile = webContents.getAllWebContents().find(contents => platform.owns(contents) &&
      platform.context(contents).profileId === profile.profileId);
    assert.ok(restoredProfile);
    assert.equal((await platform.handle(restoredProfile, 'browser.state') as { workspaceId: string }).workspaceId, chosenWorkspace);
    platform.context(restoredProfile).window.close();
    await call('browser.profiles.guest');
    const guest = webContents.getAllWebContents().find(contents => platform.owns(contents) && platform.context(contents).privateMode);
    assert.ok(guest);
    assert.equal(platform.context(guest).session.isPersistent(), false);
    assert.equal((await platform.handle(guest, 'browser.state') as { guestMode: boolean }).guestMode, true);
    platform.context(guest).window.close();
    await call('browser.workspaces.switch', { id: 'work' });
    await call('browser.workspaces.switch', { id: 'personal' });
    await call('browser.profiles.startup', { id: profile.profileId });
    await writeFile(join(root, 'expected.json'), JSON.stringify({ enabled: zipCandidate.id, disabled: candidate.id,
      startupProfile: profile.profileId, startupWorkspace: chosenWorkspace }));
    assert.equal(window.isVisible(), !hiddenTestWindow);
    console.log(JSON.stringify({ phase, versions: process.versions, apiProbe, devToolsDispatch,
      checks: ['trusted preload only', 'real document', 'Chrome Web Store listing opens an Electron tab without installing',
        'trusted menu z-order preserves live website bounds and visibility',
        'Back/Forward', 'Reader', 'Find', 'group/vertical/split',
        ...(hiddenTestWindow ? ['HTML fullscreen entry and exit with the native window hidden'] : []),
        'folder script and CSS', 'extension popup + MV3 worker', 'declined then approved scoped CRX3 update',
        'actual Off', 'wrapped ZIP', 'isolated and private sessions', 'named profile window isolation and reopen'] }));
  } finally {
    platform.dispose();
    data?.close();
  }
}

void run().then(() => app.exit(0), (error: unknown) => {
  console.error(error);
  app.exit(1);
});
