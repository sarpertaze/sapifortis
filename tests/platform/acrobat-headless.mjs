import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CdpConnection } from '../../benchmarks/browser.mjs';
import { createAcrobatPdfFixture } from './acrobat-pdf-fixture.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const options = process.argv.slice(2);
const get = name => options.find(value => value.startsWith(name + '='))?.slice(name.length + 1);
const fixtureOnly = options.includes('--baseline-only');
const probeNativeMimeFeature = options.includes('--probe-native-mime-feature');
assert.ok(!fixtureOnly || !probeNativeMimeFeature, 'The native MIME feature probe requires the verified Adobe extension.');
const extensionId = 'efaidnbmnnnibpcajpcglclefindmkaj';
const builtinId = 'mhjfbmdgcfjbbpaeojofohoefgiehjai';
const extensionOrigin = 'chrome-extension://' + extensionId;
const builtinOrigin = 'chrome-extension://' + builtinId;
const evidence = path.resolve(get('--evidence') ?? 'evidence/local/acrobat-runtime');
const engine = JSON.parse(await readFile(path.join(root, 'engine-lock.json'), 'utf8'));
assert.equal(engine.electron, '45.7.0', 'Use the selected official stock Electron version.');
const executable = path.join(root, '.cache', 'electron', engine.electron, 'electron.exe');
const fixture = createAcrobatPdfFixture();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const allowedAssets = options.filter(value => value.startsWith('--allow-asset=')).map(value => new URL(value.slice(14)));
for (const url of allowedAssets) assert.ok(url.protocol === 'https:' && !url.username && !url.password &&
  !url.port && !url.search && !url.hash && !url.href.includes('*'), 'Pass an exact public HTTPS asset.');
const result = {
  startedAt: new Date().toISOString(), evidence, testedExecutable: executable, fixtureOnly,
  fixture: { marker: fixture.marker, sha256: fixture.sha256, page: fixture.page, rectangles: fixture.rectangles },
  phases: {}, errors: [], requests: [], fixtureResponses: [], rejectedProxyRequests: [], worker: [], browserTargets: [],
  constraints: { hidden: true, profile: 'disposable persistent partition', plugins: true, extensionFileAccess: false,
    permissionBypass: false, identityActions: false, defaultNetwork: 'loopback only',
    requestedNativeMimeFeature: probeNativeMimeFeature ? 'ApiMimeHandler' : null, allowedAssets: allowedAssets.map(url => url.href) },
};
const tempRoot = await realpath(os.tmpdir());
const scratch = await mkdtemp(path.join(tempRoot, 'sapifortis-acrobat-'));
await mkdir(evidence, { recursive: true });
let main, fixtureServer, proxyServer, browser, browserUrl, ended = false, commandId = 1;
let phase = 'bootstrap';
const attached = new Map();
const workerSessions = new Map();
let processOutput = '';
let scratchValidated = false;
let originalTree;
let disposableTree;
let disposableBefore;

function redact(value) {
  return String(value ?? '').replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']+/gu, '$1').slice(0, 600);
}

function address(value) {
  try {
    const url = new URL(value);
    return (url.host ? url.protocol + '//' + url.host : url.protocol) + url.pathname;
  } catch { return ''; }
}

async function inventory(directory) {
  const files = [];
  async function visit(current, relative = '') {
    const entries = (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      const name = relative + entry.name;
      if (entry.isDirectory()) await visit(absolute, name + '/');
      else {
        assert.ok(entry.isFile(), 'The projection contains an unsupported link or special file.');
        const bytes = await readFile(absolute);
        files.push([name, bytes.length, sha(bytes)]);
      }
    }
  }
  await visit(directory);
  return { files, count: files.length, sha256: sha(JSON.stringify(files)) };
}

function inventoryDiff(before, after) {
  const originals = new Map(before.files.map(([name, size, hash]) => [name, String(size) + ':' + hash]));
  const current = new Map(after.files.map(([name, size, hash]) => [name, String(size) + ':' + hash]));
  return [...new Set([...originals.keys(), ...current.keys()])].flatMap(name => {
    const first = originals.get(name);
    const last = current.get(name);
    return first === last ? [] : [{ name, action: first && last ? 'changed' : first ? 'removed' : 'added' }];
  });
}

function verifiedTreeDigest(inventory) {
  const hash = createHash('sha256');
  const byName = new Map(inventory.files.map(([name, , digest]) => [name, digest]));
  for (const name of [...byName.keys()].sort()) {
    hash.update(name).update('\0').update(Buffer.from(byName.get(name), 'hex'));
  }
  return hash.digest('hex');
}

async function until(work, timeout, reason) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (ended) {
      const fatal = await readFile(path.join(scratch, 'fatal.txt'), 'utf8').catch(() => '');
      throw new Error('Stock Electron exited before ' + reason + ' ' + redact(fatal || processOutput));
    }
    const value = await work();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + reason);
}

async function request(type, data = {}) {
  const id = commandId++;
  const name = path.join(scratch, 'command-' + id + '.json');
  await writeFile(name, JSON.stringify({ type, ...data }), { flag: 'wx' });
  const output = await until(async () => {
    try { return JSON.parse(await readFile(path.join(scratch, 'reply-' + id + '.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  }, 14000, 'runtime command ' + type);
  if (!output.ok) throw new Error(output.reason);
  return output.result;
}

function launchServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function serveFixture() {
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url, 'http://localhost');
    if (result.requests.length < 140) result.requests.push({ phase, path: url.pathname, range: incoming.headers.range ?? null });
    if (url.pathname.startsWith('/open-')) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('<!doctype html><title>Ordinary site PDF link</title>' +
        '<style>body{padding:32px}a{display:inline-block;margin:18px;padding:20px}</style>' +
        '<a id="open-pdf" href="/fixture.pdf">Open test PDF</a>' +
        '<script>document.querySelector("a").addEventListener("click",event=>sessionStorage.setItem("pdfClickTrusted",String(event.isTrusted)))</script>');
      return;
    }
    if (url.pathname !== '/fixture.pdf' || !['GET', 'HEAD'].includes(incoming.method)) { response.writeHead(404).end(); return; }
    const bytes = fixture.pdf;
    const prefix = incoming.headers.range;
    const range = typeof prefix === 'string' && /^bytes=(\d+)-(\d*)$/u.exec(prefix);
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Math.min(bytes.length - 1, Number(range[2])) : bytes.length - 1;
    if ((prefix && !range) || start >= bytes.length || end < start) {
      response.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length }).end();
      return;
    }
    const fields = {
      'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Content-Disposition': 'inline; filename="fixture.pdf"',
      'Content-Length': end - start + 1, 'Cache-Control': 'no-store',
    };
    const responsePhase = phase;
    if (incoming.method === 'GET') response.once('finish', () => {
      result.fixtureResponses.push({ phase: responsePhase, status: response.statusCode, mimeType: fields['Content-Type'] });
    });
    if (range) fields['Content-Range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
    response.writeHead(range ? 206 : 200, fields).end(incoming.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
  });
  return server;
}

function closedProxy() {
  const record = (method, host) => {
    if (result.rejectedProxyRequests.length < 45) result.rejectedProxyRequests.push({ phase, method, host: String(host).slice(0, 230) });
  };
  const server = createServer((incoming, response) => {
    record(incoming.method, address(incoming.url));
    response.writeHead(403).end('Closed controlled test proxy');
  });
  server.on('connect', (incoming, socket) => {
    record('CONNECT', incoming.url);
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  return server;
}

const workerApi = '(() => ({ mimeHandler: typeof globalThis.chrome?.mimeHandler, mimeHandlerPrivate: typeof globalThis.chrome?.mimeHandlerPrivate,' +
  ' mimeGetStreamInfo: typeof globalThis.chrome?.mimeHandler?.getStreamInfo, mimeGetOptions: typeof globalThis.chrome?.mimeHandler?.getMimeHandlerOptions,' +
  ' tabGetCurrent: typeof globalThis.chrome?.tabs?.getCurrent, tabCreate: typeof globalThis.chrome?.tabs?.create,' +
  ' contextMenus: typeof globalThis.chrome?.contextMenus, action: typeof globalThis.chrome?.action,' +
  ' dom: typeof globalThis.document, runtimeId: globalThis.chrome?.runtime?.id }))()';

function installWorkerCollector() {
  browser.socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Target.attachedToTarget') {
      const { targetInfo, sessionId, waitingForDebugger } = message.params;
      const adobe = targetInfo.url.startsWith(extensionOrigin + '/');
      if (adobe) {
        workerSessions.set(sessionId, address(targetInfo.url));
        result.worker.push({ phase, event: 'attached', url: address(targetInfo.url), type: targetInfo.type });
      }
      void (async () => {
        if (adobe) {
          await browser.call('Runtime.enable', {}, sessionId, 1800).catch(() => undefined);
          await browser.call('Log.enable', {}, sessionId, 700).catch(() => undefined);
        }
        if (waitingForDebugger) await browser.call('Runtime.runIfWaitingForDebugger', {}, sessionId, 1700).catch(() => undefined);
        if (adobe) {
          const api = await browser.call('Runtime.evaluate', { expression: workerApi, returnByValue: true }, sessionId, 2200).catch(() => undefined);
          if (api?.result?.value) result.worker.push({ phase, event: 'api', url: address(targetInfo.url), observed: api.result.value });
        }
      })();
      return;
    }
    if (!workerSessions.has(message.sessionId) || result.worker.length >= 100) return;
    if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails;
      result.worker.push({ phase, event: 'exception', url: address(detail.url) || workerSessions.get(message.sessionId),
        note: redact(detail.exception?.description ?? detail.text), lineNumber: detail.lineNumber });
    } else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
      result.worker.push({ phase, event: 'console-' + message.params.type, url: workerSessions.get(message.sessionId),
        note: redact(message.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ')) });
    }
  });
}

async function allTargets() {
  const { targetInfos } = await browser.call('Target.getTargets', {}, undefined, 3500);
  return targetInfos.filter(info => info.type === 'page' || info.type === 'iframe' || info.type === 'service_worker');
}

async function attach(target) {
  if (!attached.has(target.targetId)) {
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined, 3300);
    attached.set(target.targetId, sessionId);
  }
  return attached.get(target.targetId);
}

async function evaluate(sessionId, expression, awaitPromise = false) {
  const reply = await browser.call('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise,
  }, sessionId, 3500);
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
}

const selectorProbe = '(' + function inspect(mark) {
  const visible = node => Boolean(node.getClientRects().length && node.getBoundingClientRect().width);
  const discovered = [];
  const texts = [];
  const scanned = new Set();
  const collect = root => {
    if (!root || scanned.has(root) || scanned.size >= 20) return;
    scanned.add(root);
    for (const element of [...root.querySelectorAll('iframe,embed,object,pdf-viewer,canvas,svg,#Adobe-dc-view,#acrobat-trefoil-loader')].slice(0, 30)) {
      const source = element.getAttribute('src') ?? element.getAttribute('data') ?? '';
      let url;
      if (source) try {
        const parsed = new URL(source, location.href);
        url = parsed.protocol + (parsed.host ? '//' + parsed.host : '') + parsed.pathname;
      } catch { /* A malformed element source is omitted. */ }
      discovered.push({ tag: element.tagName, id: element.id, type: element.type,
        url, visible: visible(element), size: [element.clientWidth, element.clientHeight] });
    }
    if (root.body?.innerText || root.host?.innerText || root.textContent) texts.push((root.body?.innerText ?? root.host?.innerText ?? root.textContent).slice(0, 80_000));
    for (const element of [...root.querySelectorAll('*')].slice(0, 900)) if (element.shadowRoot) collect(element.shadowRoot);
  };
  collect(document);
  const text = texts.join(' ');
  return { url: location.protocol + (location.host ? '//' + location.host : '') + location.pathname, title: document.title,
    readyState: document.readyState, viewport: [innerWidth, innerHeight], markerPresent: text.includes(mark),
    excerpt: document.body?.innerText.replace(/\s+/g, ' ').trim().slice(0, 260),
    elements: discovered.slice(0, 50), api: location.protocol === 'chrome-extension:' ? {
      id: chrome?.runtime?.id, mimeHandler: typeof chrome?.mimeHandler,
      getStreamInfo: typeof chrome?.mimeHandler?.getStreamInfo, tabsGetCurrent: typeof chrome?.tabs?.getCurrent,
    } : undefined };
}.toString() + ')(' + JSON.stringify(fixture.marker) + ')';

async function nativePdfStream(adobe, fixtureUrl) {
  if (!adobe?.sessionId) return { state: 'adobe-frame-unavailable' };
  try {
    return await evaluate(adobe.sessionId, '(' + async function inspect(expected) {
      const handler = globalThis.chrome?.mimeHandler;
      if (typeof handler?.getStreamInfo !== 'function') return { state: 'api-unavailable' };
      const info = await Promise.race([
        handler.getStreamInfo(),
        new Promise(resolve => setTimeout(() => resolve(null), 1500)),
      ]);
      if (!info) return { state: 'stream-unavailable' };
      return {
        state: 'available', originalUrlMatches: info.originalUrl === expected,
        mimeTypeMatches: info.mimeType === 'application/pdf', topLevel: info.embedded === false,
        streamReferencePresent: typeof info.streamUrl === 'string' && info.streamUrl.length > 0,
      };
    }.toString() + ')(' + JSON.stringify(fixtureUrl) + ')', true);
  } catch {
    return { state: 'stream-unavailable' };
  }
}

async function nativeMimeOptions(viewerUrl) {
  const target = (await allTargets()).find(entry => entry.url === viewerUrl);
  if (!target) return { state: 'viewer-unavailable' };
  const sessionId = await attach(target);
  try {
    return await evaluate(sessionId, '(' + async function inspect() {
      const handler = globalThis.chrome?.mimeHandler;
      const getOptions = typeof handler?.getMimeHandlerOptions;
      const setOptions = typeof handler?.setMimeHandlerOptions;
      const api = { getOptions, setOptions, getStreamInfo: typeof handler?.getStreamInfo };
      if (getOptions !== 'function' || setOptions !== 'function') return { state: 'options-api-unavailable', api };
      const before = await handler.getMimeHandlerOptions('application/pdf');
      await handler.setMimeHandlerOptions('application/pdf', { enabled: true });
      const after = await handler.getMimeHandlerOptions('application/pdf');
      const enabledValue = value => typeof value?.enabled === 'boolean' ? value.enabled : null;
      return { state: 'options-read-back', api, enabledBefore: enabledValue(before), enabledAfter: enabledValue(after) };
    }.toString() + ')()', true);
  } catch (error) {
    return { state: 'options-api-failed', error: redact(error.message) };
  }
}

function frameUrls(tree) {
  return [address(tree.frame.url), ...(tree.childFrames ?? []).flatMap(frameUrls)];
}

async function snapshot(label, origin) {
  const list = await allTargets();
  const safeTargets = list.map(({ url, type }) => ({ url: address(url), type }));
  result.browserTargets.push({ label, targets: safeTargets });
  const pages = [];
  for (const target of list.filter(item => item.type !== 'service_worker' &&
    [origin + '/', extensionOrigin + '/', builtinOrigin + '/', 'chrome-error://'].some(prefix => item.url.startsWith(prefix))).slice(0, 8)) {
    try {
      const sessionId = await attach(target);
      const dom = await evaluate(sessionId, selectorProbe);
      const frames = await browser.call('Page.getFrameTree', {}, sessionId, 3000).then(reply => frameUrls(reply.frameTree)).catch(() => []);
      pages.push({ target: address(target.url), sessionId, dom, frames });
    } catch (error) { pages.push({ target: address(target.url), error: redact(error.message) }); }
  }
  const view = await request('state');
  assert.ok(view.windows.length && view.windows.every(window => window.visible === false), 'Native test windows must stay hidden.');
  const browserFrames = [...new Set([
    ...safeTargets.filter(target => target.type !== 'service_worker').map(target => target.url),
    ...view.targets.map(target => target.url),
    ...pages.flatMap(page => [page.target, ...(page.frames ?? []),
      ...(page.dom?.elements.map(element => element.url).filter(Boolean) ?? [])]),
  ])].filter(Boolean);
  return { pages, browserFrames, windows: view.windows, events: view.events };
}

async function screenshot(page, filename) {
  if (!page?.sessionId) return;
  try {
    const capture = await browser.call('Page.captureScreenshot', { format: 'png', fromSurface: true }, page.sessionId, 3700);
    const bytes = Buffer.from(capture.data, 'base64');
    await writeFile(path.join(evidence, filename), bytes);
    const raster = await request('fixture-colors', { png: capture.data });
    return { filename, sha256: sha(bytes), ...raster };
  } catch (error) { result.errors.push({ phase, screenshot: redact(error.message) }); }
}

async function navigation(name, origin, url, click = false) {
  phase = name;
  const eventOffset = (await request('state')).events.length;
  await request('navigate', { url });
  let injectedClick;
  if (click) {
    const link = await until(async () => (await allTargets()).find(target => target.url === url), 6000, 'ordinary PDF link page');
    const sessionId = await attach(link);
    const hit = await until(async () => evaluate(sessionId, "(() => { const a=document.querySelector('#open-pdf'); if(!a)return null; const r=a.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return document.elementFromPoint(x,y)===a?{x,y}:null; })()"), 4000, 'usable PDF link');
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hit }, sessionId, 2000);
    await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...hit, button: 'left', buttons: 1, clickCount: 1 }, sessionId, 2000);
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...hit, button: 'left', buttons: 0, clickCount: 1 }, sessionId, 2000);
    injectedClick = { devtoolsInput: true, ...hit };
  }
  await delay(name === 'direct-adobe-diagnostic' ? 4100 : 3000);
  const capture = await snapshot(name, origin);
  const phaseEvents = capture.events.slice(eventOffset);
  const adobe = capture.pages.find(page => page.dom?.url?.startsWith(extensionOrigin + '/viewer.html'));
  const builtin = capture.browserFrames.some(entry => entry.startsWith(builtinOrigin + '/'));
  const loopbackTopLevelPdfObserved = phaseEvents.some(event => event.type === 'navigation-start' &&
    event.isMainFrame && event.url === origin + '/fixture.pdf');
  const fixturePdfResponse = result.fixtureResponses.some(response => response.phase === name &&
    [200, 206].includes(response.status) && response.mimeType === 'application/pdf');
  const output = {
    url: address(url), injectedClick, loopbackTopLevelPdfObserved, fixturePdfResponse,
    adobeViewerDocument: capture.browserFrames.some(entry => entry.startsWith(extensionOrigin + '/viewer.html')),
    adobeOwnFixtureMarker: Boolean(adobe?.dom?.markerPresent && !builtin && loopbackTopLevelPdfObserved),
    chromeBuiltinPdf: builtin, frames: capture.browserFrames, windows: capture.windows,
    pages: capture.pages.map(({ sessionId, ...entry }) => entry), events: phaseEvents.slice(-48),
  };
  const primary = capture.pages.find(page => page.target === origin + '/fixture.pdf');
  output.raster = await screenshot(adobe ?? primary ?? capture.pages[0], name + '.png');
  output.screenshot = output.raster?.filename;
  output.fixtureRasterVisible = Boolean(output.raster?.matches.every(match => match.count >= 16));
  output.nativePdfStream = loopbackTopLevelPdfObserved ? await nativePdfStream(adobe, origin + '/fixture.pdf') :
    { state: 'not-a-pdf-navigation' };
  if (injectedClick && primary?.sessionId) {
    injectedClick.trustedInOriginStorage = await evaluate(primary.sessionId,
      "sessionStorage.getItem('pdfClickTrusted')").catch(() => null);
  }
  return output;
}

function pdfAcceptance(probe, requireTrustedClick = false) {
  const stream = probe?.nativePdfStream;
  const checks = {
    topLevelPdfResponse: probe?.loopbackTopLevelPdfObserved === true && probe.fixturePdfResponse === true,
    trustedClick: requireTrustedClick ? probe?.injectedClick?.trustedInOriginStorage === 'true' : null,
    adobeFrame: probe?.adobeViewerDocument === true,
    usedAdobeInsteadOfBuiltin: probe?.chromeBuiltinPdf === false,
    linkedStream: stream?.state === 'available' && stream.originalUrlMatches && stream.mimeTypeMatches &&
      stream.topLevel && stream.streamReferencePresent,
    adobeDocumentText: probe?.adobeOwnFixtureMarker === true,
    knownAdobeDocumentPixels: probe?.adobeViewerDocument === true && probe.fixtureRasterVisible === true,
  };
  return { ...checks, passed: Object.values(checks).every((value) => value === true || value === null) };
}

try {
  scratchValidated = path.dirname(scratch) === tempRoot && path.basename(scratch).startsWith('sapifortis-acrobat-');
  assert.ok(scratchValidated);
  let extensionPath;
  if (!fixtureOnly) {
    assert.ok(get('--extension'), 'Pass the verified signed Adobe projection directory.');
    originalTree = await realpath(path.resolve(get('--extension')));
    const provenance = JSON.parse(await readFile(path.join(path.dirname(originalTree), 'verified-projection.json'), 'utf8'));
    assert.equal(provenance.storePublisherProof, true);
    assert.equal(provenance.independentId, extensionId);
    assert.equal(await realpath(provenance.loadPath), originalTree);
    const archivePath = await realpath(provenance.archivePath);
    assert.equal(path.dirname(archivePath), path.dirname(originalTree));
    assert.equal(sha(await readFile(archivePath)), provenance.archiveSha256, 'The preserved signed archive changed.');
    const manifestBytes = await readFile(path.join(originalTree, 'manifest.json'));
    assert.equal(sha(manifestBytes), provenance.projectedManifestSha256, 'The local manifest projection identity changed.');
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    const calculatedId = sha(Buffer.from(manifest.key, 'base64')).slice(0, 32).replace(/[a-f0-9]/gu, value =>
      String.fromCharCode(97 + Number.parseInt(value, 16)));
    assert.equal(calculatedId, extensionId);
    assert.equal(manifest.mime_types_handler['application/pdf'].handler_url, 'viewer.html');
    assert.equal(manifest.mime_types_handler['application/pdf'].can_embed, false);
    const before = await inventory(originalTree);
    assert.equal(before.count, provenance.fileCount);
    assert.equal(verifiedTreeDigest(before), provenance.projectedTreeDigest, 'The verified projection tree changed.');
    disposableTree = path.join(scratch, 'adobe-projection');
    await cp(originalTree, disposableTree, { recursive: true, errorOnExist: true, force: false });
    disposableBefore = await inventory(disposableTree);
    assert.deepEqual(disposableBefore, before, 'Disposable extension copy does not match the verified staging tree.');
    extensionPath = disposableTree;
    result.copyIntegrity = { manifestSha256: sha(manifestBytes), canonicalInventorySha256: before.sha256,
      disposableInventorySha256: disposableBefore.sha256, fileCount: before.count };
    result.publisher = { id: calculatedId, version: manifest.version, archiveSha256: provenance.archiveSha256,
      projectedTreeDigest: provenance.projectedTreeDigest, projectedManifestSha256: provenance.projectedManifestSha256,
      installedByThisTest: false, declaredViewer: 'viewer.html', declaredWorker: manifest.background.service_worker,
      declaredActionPopup: manifest.action?.default_popup ?? null };
  }
  fixtureServer = serveFixture();
  proxyServer = closedProxy();
  const [port, proxyPort] = await Promise.all([launchServer(fixtureServer), launchServer(proxyServer)]);
  const origin = 'http://127.0.0.1:' + port;
  const fixtureUrl = origin + '/fixture.pdf';
  const configPath = path.join(scratch, 'config.json');
  await Promise.all([
    copyFile(fileURLToPath(new URL('acrobat-headless-runtime.cjs', import.meta.url)), path.join(scratch, 'main.cjs')),
    writeFile(path.join(scratch, 'package.json'), JSON.stringify({ name: 'sapifortis-acrobat-headless-fixture', main: 'main.cjs', private: true })),
    writeFile(configPath, JSON.stringify({ fixtureUrl, extensionPath, extensionId, fixtureColors: fixture.rectangles.map(rectangle => rectangle.rgb),
      rejectionProxy: 'http://127.0.0.1:' + proxyPort, allowedAssets: allowedAssets.map(url => url.href) })),
  ]);
  main = spawn(executable, [scratch, '--acrobat-test-config=' + configPath,
    ...(probeNativeMimeFeature ? ['--enable-features=ApiMimeHandler'] : []),
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], {
    cwd: scratch, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  main.once('error', error => { ended = true; result.errors.push({ phase, error: error.message }); });
  main.once('exit', (code, signal) => { ended = true; result.exit = { code, signal }; });
  for (const stream of [main.stdout, main.stderr]) stream.on('data', chunk => {
    processOutput = (processOutput + chunk.toString()).slice(-16000);
    browserUrl ??= /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/u.exec(processOutput)?.[1];
  });
  await until(() => browserUrl, 10000, 'official Electron DevTools loopback');
  await until(async () => readFile(path.join(scratch, 'ready.json'), 'utf8').catch(() => undefined), 10000, 'hidden fixture app');
  browser = await CdpConnection.connect(browserUrl);
  const runtime = await request('state');
  assert.equal(runtime.versions.electron, engine.electron);
  assert.equal(runtime.versions.chrome, engine.chrome);
  assert.equal(runtime.arch, 'x64');
  result.runtime = { engine: runtime.versions.electron, chromium: runtime.versions.chrome, architecture: runtime.arch, plugins: runtime.testUsesPlugins };
  if (probeNativeMimeFeature) assert.equal(runtime.enabledFeatures, 'ApiMimeHandler');
  result.phases.baseline = await navigation('builtin-control', origin, fixtureUrl);
  console.log(JSON.stringify({ checkpoint: 'builtin-control', observed: result.phases.baseline.chromeBuiltinPdf }));
  if (!fixtureOnly) {
    installWorkerCollector();
    await browser.call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
      filter: [{ type: 'service_worker', exclude: false }, { exclude: true }] }, undefined, 4000);
    phase = 'extension-load';
    try { result.load = await request('adobe-load'); }
    catch (error) { result.load = { state: 'failed', reason: redact(error.message) }; }
    console.log(JSON.stringify({ checkpoint: 'extension-load', actual: result.load }));
    if (result.load.state === 'loaded') {
      assert.equal(result.load.id, extensionId);
      result.phases.link = await navigation('adobe-pdf-link', origin, origin + '/open-linked', true);
      if (probeNativeMimeFeature) {
        await navigation('adobe-native-mime-options', origin, extensionOrigin + '/viewer.html');
        result.nativeMimeOptions = await nativeMimeOptions(extensionOrigin + '/viewer.html');
      }
      result.phases.mime = await navigation('adobe-top-level-mime', origin, fixtureUrl);
      if (!probeNativeMimeFeature && !result.phases.mime.adobeViewerDocument && !result.phases.link.adobeViewerDocument) {
        result.phases.directWithoutStream = await navigation('direct-adobe-diagnostic', origin, extensionOrigin + '/viewer.html');
      }
      if (allowedAssets.length && ![result.phases.link, result.phases.mime].some(probe => probe.adobeOwnFixtureMarker && probe.fixtureRasterVisible)) {
        await request('asset-mode');
        result.phases.exactPublicAsset = await navigation('adobe-exact-public-asset', origin, fixtureUrl);
      }
    }
    const current = await request('state');
    result.finalRuntimeEvents = current.events;
  }
  if (!fixtureOnly) {
    result.acceptance = { mime: pdfAcceptance(result.phases.mime), link: pdfAcceptance(result.phases.link, true) };
  }
  result.adobeVerifiedPdf = result.acceptance?.mime.passed === true && result.acceptance.link.passed;
  result.status = fixtureOnly ? 'baseline-completed' :
    result.adobeVerifiedPdf ? 'adobe-pdf-rendered' : result.load?.state === 'loaded' ? 'identity-loaded-viewer-unverified' : 'extension-load-failed';
  process.exitCode = fixtureOnly || result.adobeVerifiedPdf ? 0 : 2;
} catch (error) {
  result.status = 'harness-error';
  result.errors.push({ phase, error: redact(error.message) });
  process.exitCode = 1;
} finally {
  if (main && !ended) await request('close').catch(() => undefined);
  for (let attempt = 0; main && !ended && attempt < 20; attempt++) await delay(100);
  if (main && !ended) main.kill();
  browser?.close();
  for (const listener of [fixtureServer, proxyServer]) if (listener) {
    listener.closeAllConnections();
    await new Promise(resolve => listener.close(resolve));
  }
  if (disposableBefore && disposableTree && originalTree) {
    const [after, canonicalAfter] = await Promise.all([inventory(disposableTree), inventory(originalTree)]);
    Object.assign(result.copyIntegrity, { disposableAfterSha256: after.sha256, filesAfter: after.count,
      disposablyChanged: inventoryDiff(disposableBefore, after), canonicalAfterSha256: canonicalAfter.sha256,
      canonicalUnchanged: canonicalAfter.sha256 === result.copyIntegrity.canonicalInventorySha256 });
  }
  if (scratchValidated && path.dirname(await realpath(scratch)) === tempRoot) {
    await rm(scratch, { force: true, recursive: true, maxRetries: 4 }).catch(error => result.errors.push({ cleanup: error.code }));
  }
  result.finishedAt = new Date().toISOString();
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ evidence: path.join(evidence, 'result.json'), status: result.status,
    runtime: result.runtime, load: result.load, adobeOwnPdf: result.adobeVerifiedPdf, acceptance: result.acceptance,
    nativeMimeOptions: result.nativeMimeOptions,
    phases: Object.fromEntries(Object.entries(result.phases).map(([key, value]) =>
      [key, { builtin: value.chromeBuiltinPdf, adobe: value.adobeViewerDocument, marker: value.adobeOwnFixtureMarker }])),
    errors: result.errors }));
}
