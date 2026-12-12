import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { browserPaths, CdpConnection, until } from '../../benchmarks/browser.mjs';

const output = process.argv[2];
if (!output) throw new Error('Supply a new evidence JSON path.');
const sideChat = 'https://chatgpt.com/?surface=browser_side_chat';
const root = await realpath(tmpdir());
const profile = await mkdtemp(join(root, 'sapifortis-brave-anonymous-'));
const server = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><title>Anonymous loopback frame control</title><iframe src="${sideChat}" title="Anonymous frame"></iframe>`);
});

function safeDocument(raw) {
  try {
    const url = new URL(raw);
    if (url.hostname !== 'chatgpt.com') return;
    const path = /^\/(?:auth\/(?:login|error|signup))?$/.test(url.pathname) ? url.pathname : '(other)';
    return { origin: url.origin, path };
  } catch { /* Unknown URLs are outside this comparison. */ }
}

function consoleClass(raw) {
  const categories = [/frame-ancestors/i, /refused to (?:frame|connect)/i, /certificate|ERR_CERT_/i, /blocked by client/i,
    /hit a snag/i, /blocked by response/i, /challenge/i];
  const labels = ['frame-ancestors', 'frame-refused', 'certificate', 'client-blocked', 'hit-a-snag', 'response-blocked', 'challenge'];
  const matched = categories.findIndex((pattern) => pattern.test(raw));
  return matched === -1 ? undefined : labels[matched];
}

let child;
let cdp;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const localUrl = `http://127.0.0.1:${server.address().port}/`;
  const args = ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--disable-background-networking', '--disable-sync', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, 'about:blank'];
  child = spawn(browserPaths.brave, args, { windowsHide: true, stdio: 'ignore' });
  const port = await until(async () => Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]),
    Boolean, 'Isolated Brave CDP did not start', 9000);
  const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.json());
  assert.match(version['User-Agent'], /HeadlessChrome/);
  cdp = await CdpConnection.connect(version.webSocketDebuggerUrl);
  const { targetInfos } = await cdp.call('Target.getTargets');
  const target = targetInfos.find(({ type, url }) => type === 'page' && url === 'about:blank');
  assert.ok(target);
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  let active;
  const sessionKeys = new Map();
  const received = new Set();
  cdp.socket.addEventListener('message', (event) => {
    const { method, params, sessionId: eventSession } = JSON.parse(event.data);
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'iframe') {
      void cdp.call('Network.enable', {}, params.sessionId, 3000).catch(() => {});
      void cdp.call('Log.enable', {}, params.sessionId, 3000).catch(() => {});
    }
    if (!active) return;
    const category = method === 'Log.entryAdded' ? consoleClass(params.entry.text) : undefined;
    if (category) active.console.add(category);
    if (method === 'Network.requestWillBeSent' && params.type === 'Document') {
      const document = safeDocument(params.request.url);
      if (document) sessionKeys.set(`${eventSession}:${params.requestId}`, active);
      if (params.redirectResponse) {
        const previous = safeDocument(params.redirectResponse.url);
        if (previous) received.add(JSON.stringify({ phase: active.name, ...previous, status: params.redirectResponse.status, redirect: true }));
      }
    }
    if (method === 'Network.responseReceived' && params.type === 'Document') {
      const document = safeDocument(params.response.url);
      if (document) received.add(JSON.stringify({ phase: active.name, ...document, status: params.response.status, redirect: false }));
    }
    if (method === 'Network.loadingFailed') {
      const phase = sessionKeys.get(`${eventSession}:${params.requestId}`);
      if (phase) {
        const reason = typeof params.blockedReason === 'string' && /^[a-zA-Z-]{1,32}$/.test(params.blockedReason) ? params.blockedReason : undefined;
        phase.failure.add(reason ?? (/^net::ERR_[A-Z_]+$/.test(params.errorText) ? params.errorText : 'network-failure'));
      }
    }
  });
  await cdp.call('Network.enable', {}, sessionId);
  await cdp.call('Log.enable', {}, sessionId);
  await cdp.call('Page.enable', {}, sessionId);
  await cdp.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);

  const classify = `(() => {
    const text = document.body?.innerText ?? '';
    const shortPath = /^\\/(?:auth\\/(?:login|error|signup))?$/.test(location.pathname) ? location.pathname : '(other)';
    const screen = /hit a snag|something went wrong/i.test(text) ? 'hit-a-snag' :
      /sign in|log in|continue with google/i.test(text) || /\\/auth\\/login/.test(location.pathname) ? 'signin' :
      /enable javascript|verify you are human|checking your browser/i.test(text) ? 'challenge' :
      location.protocol === 'chrome-error:' ? 'browser-error' : text.length > 0 ? 'other' : 'empty';
    return { origin: location.hostname === 'chatgpt.com' ? location.origin : location.protocol, path: shortPath, screen,
      iframeCount: document.querySelectorAll('iframe').length };
  })()`;

  async function navigate(name, url) {
    const phase = { name, console: new Set(), failure: new Set() };
    active = phase;
    await cdp.call('Page.navigate', { url }, sessionId, 8000).catch(() => {});
    await delay(6500);
    const document = await cdp.evaluate(sessionId, classify).catch(() => ({ screen: 'no-inspectable-document' }));
    const tree = await cdp.call('Page.getFrameTree', {}, sessionId, 2500).catch(() => undefined);
    const children = tree?.frameTree?.childFrames?.map(({ frame }) =>
      safeDocument(frame.url) ?? { origin: frame.url.startsWith('chrome-error:') ? 'chrome-error:' : '(other)' }) ?? [];
    return { name, document, iframeDocuments: children, console: [...phase.console], failures: [...phase.failure] };
  }

  const phases = [await navigate('direct-top-level', sideChat), await navigate('loopback-parent-frame-control', localUrl)];
  active = undefined;
  const report = { checkedAt: new Date().toISOString(), chromium: version.Browser, headless: true,
    isolatedTemporaryProfile: true, extensionWorkerLoaded: false, desktopNativeMessagingUsed: false,
    installedPublisherPackageTest: false, credentialEntry: false, phases,
    chatgptDocumentResponses: [...received].map((entry) => JSON.parse(entry)) };
  await writeFile(resolve(output), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally {
  if (cdp) {
    await cdp.call('Browser.close', {}, undefined, 3000).catch(() => {});
    cdp.close();
  }
  if (child?.exitCode === null && child.pid) child.kill();
  server.close();
  const checked = await realpath(profile);
  if (dirname(checked) === root && basename(checked).startsWith('sapifortis-brave-anonymous-')) {
    await rm(checked, { recursive: true, force: true, maxRetries: 3 });
  }
}
