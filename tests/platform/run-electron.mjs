import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { createAcrobatPdfFixture } from './acrobat-pdf-fixture.mjs';

const engine = JSON.parse(await readFile('engine-lock.json', 'utf8'));
const executable = resolve('.cache', 'electron', engine.electron, 'electron.exe');
const parent = await realpath(tmpdir());
const root = await mkdtemp(join(parent, 'sapifortis-platform-fixture-'));
await mkdir(join(root, 'Chromium'));
await writeFile(join(root, 'test-preload.cjs'), "require('electron').contextBridge.exposeInMainWorld('sapifortisFixture', 'trusted-preload');\n");
await copyFile('src/preload/extension-context-menu.cjs', join(root, 'extension-context-menu.cjs'));
if (process.env.SAPIFORTIS_TEST_CHATGPT_CRX) {
  await writeFile(join(root, 'extension-context-menu.cjs'), `
if (boot?.value?.installEvents) contextBridge.executeInMainWorld({func: () => {
  // Observe the publisher's real offscreen host in a disposable, signed-out profile.
  // The account-scoped control handler is unavailable here. Stop at the first RPC.
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg !== 'fixture-kernel' || sender.id !== chrome.runtime.id) return;
    const observe = port => {
      if (port.name !== 'browser-use-kernel:local-test') return;
      port.onMessage.addListener(message => {
        chrome.runtime.onConnect.removeListener(observe);
        reply({ tab: Boolean(port.sender.tab), method: message.method });
      });
    };
    chrome.runtime.onConnect.addListener(observe);
    (async () => {
      const url = 'js-kernel-offscreen.html';
      await chrome.offscreen.createDocument({url,reasons:['IFRAME_SCRIPTING','WORKERS'],justification:'Test isolated kernel'});
      await chrome.runtime.sendMessage({type:'js-kernel:execute',scopeId:'local-test',id:crypto.randomUUID(),
        script:'console.log(6*7)',requestMeta:{}});
    })().catch(e=>reply(e.message));
    return true;
  });
}});
`, { flag: 'a' });
}
const bundle = join(root, 'platform-fixture.cjs');
await build({ entryPoints: ['tests/platform/platform.electron.ts'], format: 'cjs', platform: 'node', target: 'node24',
  bundle: true, external: ['electron'], outfile: bundle });
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  if (path === '/cookie-check') {
    response.writeHead(200,{'Cache-Control':'no-store','Set-Cookie':'embedded=one; Path=/; SameSite=None; Secure; Partitioned'});
    return response.end('ok');
  }
  if (path === '/fixture-download') {
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="fixture.txt"' });
    return response.end('Sapifortis extension download fixture');
  }
  if (path === '/fixture.pdf') {
    response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store' });
    return response.end(createAcrobatPdfFixture().pdf);
  }
  if (path === '/open-linked') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    return response.end(`<!doctype html><title>PDF link fixture</title><a id="open-pdf" href="/fixture.pdf">Open test PDF</a>
      <script>document.getElementById('open-pdf').addEventListener('click', event =>
        sessionStorage.setItem('pdfClickTrusted', String(event.isTrusted)));</script>`);
  }
  const name = path === '/two' ? 'two' : 'one';
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><title>Fixture ${name}</title><article><h1>Fixture ${name}</h1>
    <p>Recognizable text for Reader and Find.</p><p id="translate-selection">Hello world</p><form>private form value</form></article>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const site = `http://127.0.0.1:${server.address().port}`;
const runtimeEnv = { ...process.env };
delete runtimeEnv.ELECTRON_RUN_AS_NODE;
const phases = process.argv.includes('--store-only') ? ['store'] : process.argv.includes('--store') ?
  ['install', 'restart', 'store'] : ['install', 'restart'];
try {
  if (runtimeEnv.SAPIFORTIS_TEST_CHATGPT_CRX && phases.includes('store')) {
    if (runtimeEnv.SAPIFORTIS_INPUT_PROBE === '1') phases.push('chat-unload');
    phases.push('chat-restart');
  }
  for (const stage of phases) {
    const restoring = stage === 'chat-restart' || stage === 'chat-unload';
    const phase = restoring ? 'store' : stage;
    const child = spawn(executable, [bundle], { stdio: 'inherit', env: { ...runtimeEnv,
      SAPIFORTIS_TEST_CHAT_RESTART: restoring ? '1' : '0',
      SAPIFORTIS_TEST_CHAT_UNLOAD: stage === 'chat-unload' ? '1' : '0',
      SAPIFORTIS_TEST_PLATFORM_ROOT: root, SAPIFORTIS_TEST_PLATFORM_SITE: site, SAPIFORTIS_TEST_PLATFORM_PHASE: phase,
      SAPIFORTIS_TEST_PLATFORM_VISIBLE: String(process.argv.includes('--visible')) } });
    const timer = setTimeout(() => child.kill(), phase === 'store' ? 150000 : 45000);
    try {
      const [code] = await once(child, 'exit');
      assert.equal(code, 0, `Electron ${phase} phase`);
    } finally {
      clearTimeout(timer);
    }
  }
} finally {
  server.close();
  const target = await realpath(root);
  if (dirname(target) === parent && /^sapifortis-platform-fixture-/u.test(basename(target))) {
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  }
}
