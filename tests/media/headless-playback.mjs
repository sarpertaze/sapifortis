import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { assertsHiddenPackage, CdpConnection } from '../../benchmarks/browser.mjs';

const args = new Map(process.argv.slice(2).map(argument => {
  const split = argument.indexOf('=');
  return split < 0 ? [argument, true] : [argument.slice(0, split), argument.slice(split + 1)];
}));
const sourceBuild = args.has('--source');
let executable;
if (sourceBuild) {
  assert.ok(args.has('--local-only') && !args.has('--exe'), 'Source checks require --local-only and no packaged executable.');
  const lock = JSON.parse(await readFile('engine-lock.json','utf8'));
  executable = path.resolve('.cache','electron',lock.electron,'electron.exe');
} else {
  assert.equal(typeof args.get('--exe'), 'string', 'Pass --exe=<absolute-or-relative Sapifortis.exe path>.');
  executable = path.resolve(args.get('--exe'));
  assert.equal(path.basename(executable).toLowerCase(), 'sapifortis.exe');
}
const strictFullscreen = args.has('--strict-fullscreen');
const localOnly = args.has('--local-only');
const fixtureCodec = args.get('--codec') ?? 'webm';
assert.ok(fixtureCodec === 'webm' || fixtureCodec === 'mp4', 'Use --codec=webm or --codec=mp4.');
const publicWatch = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const websiteViewport = { x: 0, y: 96, width: 1280, height: 720 };
const evidence = path.resolve(args.get('--evidence') ?? 'evidence/local/media-headless');
const scratch = await mkdtemp(path.join(os.tmpdir(), 'sapifortis-media-test-'));
const sockets = new Set();
const textEvidence = [];
const report = {
  startedAt: new Date().toISOString(), platform: process.platform, headless: true, strictFullscreen,
  sourceBuild, executable, passed: false, live: { url: publicWatch, status: 'pending' },
  fixture: { kind: fixtureCodec, status: 'pending' }, hiddenChecks: [],
};
const execute = promisify(execFile);
let server, child, exited, browserSocket, cdpOrigin, childExit;
let serverLog = '';

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}

function trace(event, data = {}) {
  textEvidence.push(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

async function until(work, timeout = 5_000) {
  const deadline = Date.now() + timeout;
  do {
    if (exited) throw new Error('Sapifortis exited during the test.');
    const value = await work();
    if (value) return value;
    await delay(160);
  } while (Date.now() < deadline);
  return undefined;
}

async function connect(url) {
  assert.equal(new URL(url).hostname, '127.0.0.1');
  const connection = await CdpConnection.connect(url);
  sockets.add(connection);
  return (method, params = {}, timeout = 4_000) => connection.call(method, params, undefined, timeout);
}

async function evaluate(command, expression, timeout) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

async function target(test, timeout) {
  return until(async () => {
    const response = await fetch(cdpOrigin + '/json/list', { signal: AbortSignal.timeout(2_500) });
    return (await response.json()).find(item => test(item.url) && item.webSocketDebuggerUrl);
  }, timeout);
}

async function trustedClick(command, selector, fraction) {
  const hit = await evaluate(command, '(' + function locate(selector, fraction) {
    const node = document.querySelector(selector);
    if (!node) return undefined;
    const box = node.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return undefined;
    const x = Math.round(box.x + box.width * (fraction ?? .5));
    const y = Math.round(box.y + box.height / 2);
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return undefined;
    const hit = document.elementFromPoint(x, y);
    if (!(hit === node || node.contains(hit))) return undefined;
    return { x, y };
  }.toString() + ')(' + JSON.stringify(selector) + ',' + JSON.stringify(fraction ?? .5) + ')');
  if (!hit) return false;
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hit });
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...hit, button: 'left', buttons: 1, clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...hit, button: 'left', buttons: 0, clickCount: 1 });
  return true;
}

async function trustedKey(command, key, code, windowsVirtualKeyCode) {
  const input = { key, code, windowsVirtualKeyCode };
  await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...input });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', ...input });
}

const mediaSnapshot = '(' + function mediaSnapshot() {
  const player = document.querySelector('#movie_player');
  const video = document.querySelector('video.html5-main-video, video');
  const quality = video?.getVideoPlaybackQuality?.();
  const blockers = [...document.querySelectorAll(
    'yt-playability-error-supported-renderers,.ytp-error-content-wrap,#error-screen,ytd-consent-bump-v2-lightbox,tp-yt-paper-dialog[aria-modal="true"],[role="dialog"][aria-modal="true"]'
  )].filter(node => node.getClientRects().length)
    .map(node => node.textContent?.replace(/\s+/g, ' ').trim().slice(0, 260)).filter(Boolean);
  const origin = location.hostname;
  if (origin.startsWith('consent.') || origin.startsWith('accounts.')) blockers.push(origin);
  return {
    origin, path: location.pathname,
    title: document.title?.slice(0, 160), domReady: document.readyState,
    viewport: [innerWidth, innerHeight], visibility: document.visibilityState,
    fullscreenEnabled: document.fullscreenEnabled, fullscreen: Boolean(document.fullscreenElement),
    fullscreenElement: document.fullscreenElement?.id || document.fullscreenElement?.tagName || null,
    fullscreenEvents: window.__sapifortisMediaTest?.fullscreenEvents ?? [],
    inputEvents: window.__sapifortisMediaTest?.inputEvents ?? [],
    fixtureResult: window.__sapifortisFixture?.lastResult ?? null,
    fixtureFullscreenRequest: window.__sapifortisFixture?.fullscreenRequest ?? null,
    blockers,
    video: video ? {
      time: video.currentTime, duration: Number.isFinite(video.duration) ? video.duration : null,
      paused: video.paused, ended: video.ended, muted: video.muted, error: video.error ? video.error.code : null,
      readyState: video.readyState, networkState: video.networkState, width: video.videoWidth, height: video.videoHeight,
      totalFrames: quality?.totalVideoFrames ?? null, droppedFrames: quality?.droppedVideoFrames ?? null,
      seeking: video.seeking, sourceKind: video.currentSrc ? video.currentSrc.split(':', 1)[0] : null,
    } : null,
    playerState: typeof player?.getPlayerState === 'function' ? player.getPlayerState() : null,
    playerAd: player?.classList.contains('ad-showing') ?? false,
  };
}.toString() + ')()';

async function installObservers(command) {
  await evaluate(command, '(' + function observe() {
    if (window.__sapifortisMediaTest) return;
    const data = window.__sapifortisMediaTest = { fullscreenEvents: [], inputEvents: [] };
    document.addEventListener('fullscreenchange', () => {
      const element = document.fullscreenElement;
      if (data.fullscreenEvents.length < 20) data.fullscreenEvents.push({
        at: performance.now(), active: Boolean(element), element: element?.id || element?.tagName || null,
      });
    }, true);
    document.addEventListener('fullscreenerror', () => {
      if (data.fullscreenEvents.length < 20) data.fullscreenEvents.push({ at: performance.now(), error: true });
    }, true);
    for (const event of ['click', 'keydown']) document.addEventListener(event, input => {
      if (data.inputEvents.length < 20) data.inputEvents.push({
        type: input.type, trusted: input.isTrusted, key: input.key,
        target: input.target?.id || input.target?.getAttribute?.('aria-label') || input.target?.tagName || '',
      });
    }, true);
  }.toString() + ')()');
}

function safeState(state) {
  const { htmlFullscreen, fullscreen, windowVisible, loading, error, mediaPriority } = state;
  return { htmlFullscreen, fullscreen, windowVisible, loading, error, mediaPriority };
}

class NativeWindowVisible extends Error {}

async function hidden(invoke, phase) {
  const state = safeState(await invoke('browser.state'));
  report.hiddenChecks.push({ phase, ...state });
  if (state.windowVisible !== false) throw new NativeWindowVisible('The native Windows test window must stay hidden.');
  return state;
}

const fixtureHtml = [
  '<!doctype html><meta charset="utf-8"><title>Sapifortis controlled video fixture</title>',
  '<style>body{font:20px sans-serif;margin:24px}video{display:block;width:320px;height:180px;background:#111}button{margin:10px;padding:10px}</style>',
  '<h1>Controlled local video</h1><div id="media-frame"><video id="film" src="/sample" preload="auto" controls></video>',
  '<button id="play">Play</button><button id="pause">Pause</button><button id="seek">Seek to six seconds</button>',
  '<button id="full">Enter fullscreen</button><button id="exit">Exit fullscreen</button></div>',
  '<script>const video=document.querySelector("video"), state=window.__sapifortisFixture={};',
  'document.querySelector("#play").onclick=()=>video.play().then(()=>state.lastResult="playing", e=>state.lastResult=e.name);',
  'document.querySelector("#pause").onclick=()=>{video.pause();state.lastResult="paused"};',
  'document.querySelector("#seek").onclick=()=>{video.currentTime=6;state.lastResult="seek-requested"};',
  'document.querySelector("#full").onclick=event=>{state.fullscreenRequest={trusted:event.isTrusted,activation:navigator.userActivation.isActive};',
  'state.lastResult="fullscreen-requested";document.querySelector("#media-frame").requestFullscreen().then(()=>state.lastResult="fullscreen-request-resolved",e=>state.lastResult=e.name)};',
  'document.querySelector("#exit").onclick=()=>document.exitFullscreen().then(()=>state.lastResult="fullscreen-exited",e=>state.lastResult=e.name);</script>',
].join('');

async function startFixture() {
  const mediaFile = path.join(scratch, 'media.' + fixtureCodec);
  const codec = fixtureCodec === 'mp4'
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart']
    : ['-c:v', 'libvpx', '-deadline', 'realtime', '-pix_fmt', 'yuv420p', '-c:a', 'libopus'];
  await execute(args.get('--ffmpeg') ?? 'ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=240x160:rate=15',
    '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=48000', '-t', '14', '-threads', '1', ...codec, mediaFile,
  ], { windowsHide: true, timeout: 15_000, maxBuffer: 16_384 });
  const bytes = await readFile(mediaFile);
  report.fixture.source = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), seconds: 14 };
  const requests = report.fixture.requests = [];
  server = createServer((request, response) => {
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(fixtureHtml);
      return;
    }
    if (request.url !== '/sample' || !['GET', 'HEAD'].includes(request.method)) { response.writeHead(404).end(); return; }
    const range = request.headers.range;
    const match = typeof range === 'string' ? /^bytes=(\d+)-(\d*)$/.exec(range) : undefined;
    const beginning = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
    if (beginning >= bytes.length || end < beginning || (range && !match)) {
      response.writeHead(416, { 'content-range': 'bytes */' + bytes.length }).end();
      return;
    }
    if (requests.length < 24) requests.push({ method: request.method, range: range ?? null, beginning, end });
    const headers = { 'content-type': 'video/' + fixtureCodec, 'cache-control': 'no-store',
      'accept-ranges': 'bytes', 'content-length': end - beginning + 1 };
    if (match) headers['content-range'] = 'bytes ' + beginning + '-' + end + '/' + bytes.length;
    response.writeHead(match ? 206 : 200, headers).end(request.method === 'HEAD' ? undefined : bytes.subarray(beginning, end + 1));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return 'http://127.0.0.1:' + server.address().port + '/';
}

function learnEndpoint(chunk) {
  serverLog = (serverLog + chunk.toString()).slice(-8_192);
  const bound = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/[^\s]+)/.exec(serverLog);
  if (bound) { browserSocket = bound[1]; cdpOrigin = 'http://127.0.0.1:' + bound[2]; }
}

async function runFullscreen(command, invoke, probe, local) {
  const fullscreen = probe.fullscreen = {};
  await installObservers(command);
  let snapshot = await evaluate(command, mediaSnapshot);
  const before = await hidden(invoke, (local ? 'local' : 'live') + '-before-fullscreen');
  const selector = local ? '#full' : 'button.ytp-fullscreen-button';
  fullscreen.input = await trustedClick(command, selector) ? 'CDP-mouse' : null;
  if (!fullscreen.input && !local) {
    // The site's fullscreen shortcut is the fallback when an overlapping control prevents a genuine click.
    await trustedKey(command, 'f', 'KeyF', 70);
    fullscreen.input = 'CDP-key-f';
  }
  const samples = fullscreen.samples = [];
  await until(async () => {
    snapshot = await evaluate(command, mediaSnapshot);
    const state = await hidden(invoke, (local ? 'local' : 'live') + '-fullscreen-sample');
    if (samples.length < 18) samples.push({ dom: snapshot.fullscreen, shell: state.htmlFullscreen, native: state.fullscreen });
    return snapshot.fullscreen && state.htmlFullscreen &&
      (!local || snapshot.fullscreenEvents.some(event => event.active));
  }, 2_500);
  fullscreen.dom = snapshot.fullscreen;
  fullscreen.browser = samples.some(sample => sample.shell);
  fullscreen.joint = samples.some(sample => sample.dom && sample.shell);
  fullscreen.nativeStayedWindowed = samples.every(sample => sample.native === false);
  fullscreen.events = snapshot.fullscreenEvents;
  fullscreen.inputs = snapshot.inputEvents;
  fullscreen.fixtureResult = snapshot.fixtureResult;
  fullscreen.fixtureRequest = snapshot.fixtureFullscreenRequest;
  if (fullscreen.joint) {
    fullscreen.exitInput = await trustedClick(command, local ? '#exit' : selector) ? 'CDP-mouse' : null;
    if (!fullscreen.exitInput) {
      await trustedKey(command, local ? 'Escape' : 'f', local ? 'Escape' : 'KeyF', local ? 27 : 70);
      fullscreen.exitInput = local ? 'CDP-key-Escape' : 'CDP-key-f';
    }
  }
  const readExit = async () => {
    const end = await evaluate(command, mediaSnapshot);
    const state = await hidden(invoke, (local ? 'local' : 'live') + '-fullscreen-exit');
    if (end.fullscreen || state.htmlFullscreen) return false;
    if (local && fullscreen.joint && !end.fullscreenEvents.some(event => event.active === false)) return false;
    return { end, state };
  };
  let finish = await until(readExit, 1800);
  if (!finish && fullscreen.joint) {
    await trustedKey(command, 'Escape', 'Escape', 27);
    fullscreen.exitFallback = 'CDP-key-Escape';
    finish = await until(readExit, 3500);
  }
  fullscreen.exit = Boolean(finish && fullscreen.joint);
  fullscreen.finalDom = finish?.end.fullscreen;
  fullscreen.finalBrowser = finish?.state.htmlFullscreen;
  fullscreen.events = finish?.end.fullscreenEvents ?? fullscreen.events;
  fullscreen.inputs = finish?.end.inputEvents ?? fullscreen.inputs;
  fullscreen.startedInactive = !before.htmlFullscreen;
  trace(local ? 'local-fullscreen' : 'live-fullscreen', fullscreen);
}

function classifiedBlock(snapshot) {
  const joined = snapshot?.blockers?.join(' ') ?? '';
  if (/consent\.|before you continue|innan du fortsätter|çerezler|cookie consent/i.test(joined)) return 'consent-blocked';
  if (/not a bot|confirm.*human|not a robot|bekräfta.*robot/i.test(joined)) return 'bot-challenge';
  if (/accounts\.|sign in to|logga in|oturum aç/i.test(joined)) return 'auth-required';
  if (joined) return 'player-restricted';
  return null;
}

async function runPublic(invoke) {
  const probe = report.live;
  await invoke('browser.navigate', { url: publicWatch });
  const page = await target(url => /^https:\/\/(?:www\.youtube\.com\/watch\?|consent\.youtube\.com\/|accounts\.google\.com\/)/.test(url), 14_000);
  if (!page) {
    probe.navigation = safeState(await invoke('browser.state'));
    probe.status = 'no-public-page-target';
    return;
  }
  const command = await connect(page.webSocketDebuggerUrl);
  // The hidden shell can defer its first layout frame until the test supplies a viewport.
  await invoke('browser.viewport', websiteViewport);
  await hidden(invoke, 'live-loaded');
  let latest;
  await until(async () => {
    latest = await evaluate(command, mediaSnapshot);
    return classifiedBlock(latest) || latest?.video?.readyState >= 2;
  }, 15_000);
  probe.preInput = latest;
  const blocked = classifiedBlock(latest);
  if (blocked) { probe.status = blocked; return; }
  assert.equal(await evaluate(command, 'typeof window.sapifortis'), 'undefined');
  await installObservers(command);
  if (!latest?.video || latest.video.paused) {
    probe.playInput = await trustedClick(command, 'button.ytp-large-play-button') ? 'CDP-mouse' : null;
    if (!probe.playInput && await trustedClick(command, 'button.ytp-play-button')) probe.playInput = 'CDP-mouse';
    if (!probe.playInput && latest?.video) {
      await trustedKey(command, 'k', 'KeyK', 75);
      probe.playInput = 'CDP-key-k';
    }
  } else probe.playInput = 'page-autoplay';
  let playing;
  await until(async () => {
    latest = await evaluate(command, mediaSnapshot);
    if (classifiedBlock(latest)) return true;
    if (latest.video && latest.video.readyState >= 2 && !latest.video.paused && !latest.playerAd) {
      playing = latest;
      return true;
    }
    return false;
  }, 15_000);
  probe.playStart = playing ?? latest;
  if (!playing) { probe.status = classifiedBlock(latest) ?? 'public-player-not-ready'; return; }
  const advancing = await until(async () => {
    probe.playSample = await evaluate(command, mediaSnapshot);
    probe.advancedSeconds = (probe.playSample.video?.time ?? 0) - playing.video.time;
    return probe.advancedSeconds >= .5 && !probe.playSample.playerAd && probe.playSample.video?.totalFrames > 0;
  }, 12_000);
  if (!advancing) {
    probe.status = 'public-video-did-not-advance';
    return;
  }
  probe.status = 'playback-passed';
  probe.seekInput = await trustedClick(command, '.ytp-progress-bar', .55) ? 'CDP-mouse' : null;
  if (!probe.seekInput) {
    await trustedKey(command, 'l', 'KeyL', 76);
    probe.seekInput = 'CDP-key-l';
  }
  await delay(450);
  probe.seekSample = await evaluate(command, mediaSnapshot);
  probe.seekVerified = Math.abs((probe.seekSample.video?.time ?? 0) - probe.playSample.video.time) > 2;
  await runFullscreen(command, invoke, probe, false);
  const beforePause = await evaluate(command, mediaSnapshot);
  if (!beforePause.video?.paused) {
    probe.pauseInput = await trustedClick(command, 'button.ytp-play-button') ? 'CDP-mouse' : 'CDP-key-k';
    if (probe.pauseInput === 'CDP-key-k') await trustedKey(command, 'k', 'KeyK', 75);
    probe.pauseSample = await until(async () => {
      const snapshot = await evaluate(command, mediaSnapshot);
      return snapshot.video?.paused && snapshot;
    }, 2_500);
  }
  await hidden(invoke, 'live-finish');
}

async function runLocal(invoke, fixtureOrigin) {
  const probe = report.fixture;
  await invoke('browser.navigate', { url: fixtureOrigin });
  assert.ok(await until(async () => {
    const state = await invoke('browser.state');
    return state.url === fixtureOrigin && !state.loading;
  }, 8_000), 'Controlled video navigation did not finish.');
  const page = await target(url => url === fixtureOrigin);
  assert.ok(page, 'Controlled video page target was not reached.');
  const command = await connect(page.webSocketDebuggerUrl);
  await invoke('browser.viewport', websiteViewport);
  await hidden(invoke, 'local-loaded');
  assert.equal(await evaluate(command, 'typeof window.sapifortis'), 'undefined');
  await installObservers(command);
  probe.preInput = await until(async () => {
    const state = await evaluate(command, mediaSnapshot);
    return (state.video?.readyState >= 2 || state.video?.error) && state;
  }, 8_000);
  assert.ok(probe.preInput?.video?.readyState >= 2, JSON.stringify(probe.preInput?.video));
  assert.ok(await trustedClick(command, '#play'), 'The native hidden Chromium target must accept trusted Play input.');
  await delay(1_350);
  probe.playSample = await evaluate(command, mediaSnapshot);
  probe.advancedSeconds = probe.playSample.video.time - probe.preInput.video.time;
  probe.startupPassed = probe.advancedSeconds >= .65 && probe.playSample.video.totalFrames > 0;
  assert.ok(probe.playSample.inputEvents.some(item => item.target === 'play' && item.trusted));
  if (sourceBuild) {
    const state=await invoke('browser.state');
    const current=()=>invoke('browser.state').then(s=>s.tabs.find(tab=>tab.id===state.activeId));
    await invoke('browser.tabAction',{id:state.activeId,action:'mute'});
    assert.equal((await current()).muted,true);
    await delay(300);
    assert.ok((await evaluate(command,mediaSnapshot)).video.time>probe.playSample.video.time);
    await invoke('browser.tabAction',{id:state.activeId,action:'mute'});
    assert.equal((await current()).muted,false);
    probe.muteWhilePlaying=true;
  }
  assert.ok(await trustedClick(command, '#pause'));
  const paused = await evaluate(command, mediaSnapshot);
  await delay(450);
  probe.pauseSample = await evaluate(command, mediaSnapshot);
  assert.ok(probe.pauseSample.video.paused && Math.abs(probe.pauseSample.video.time - paused.video.time) < .1);
  assert.ok(await trustedClick(command, '#seek'));
  probe.seekSample = await until(async () => {
    const sample = await evaluate(command, mediaSnapshot);
    return !sample.video.seeking && Math.abs(sample.video.time - 6) < .25 && sample;
  }, 4_000);
  assert.ok(probe.seekSample, 'The controlled seek did not reach six seconds.');
  await runFullscreen(command, invoke, probe, true);
  await hidden(invoke, 'local-finish');
  // Retain the original startup threshold but collect independent controls evidence even on slow starts.
  assert.ok(probe.startupPassed, JSON.stringify(probe.playSample));
  probe.status = 'play-pause-seek-passed';
}

try {
  await mkdir(evidence, { recursive: true });
  const file = await stat(executable);
  assert.ok(file.isFile());
  report.executableBytes = file.size;
  report.executableSha256 = await sha256(executable);
  if (sourceBuild) report.mainSha256 = await sha256(path.resolve('dist/main.cjs'));
  else {
    await assertsHiddenPackage(executable);
    report.asarSha256 = await sha256(path.join(path.dirname(executable), 'resources', 'app.asar'));
  }
  const fixtureOrigin = await startFixture();
  child = spawn(executable, [...(sourceBuild ? [process.cwd()] : []), '--temporary-profile', '--hidden-test-window', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0'], { cwd: path.dirname(executable), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  childExit = new Promise(resolve => child.once('exit', (code, signal) => {
    exited = true;
    report.childExit = { code, signal };
    resolve();
  }));
  child.on('error', error => { exited = true; trace('launch-error', { error: error.message }); });
  child.stderr.on('data', learnEndpoint);
  child.stdout.on('data', learnEndpoint);
  assert.ok(await until(() => cdpOrigin, 15_000), 'Loopback CDP did not initialize.');
  const shellPage = await target(url => url === 'sapifortis://app/index.html', 12_000);
  assert.ok(shellPage, 'The trusted shell did not initialize.');
  const shell = await connect(shellPage.webSocketDebuggerUrl);
  const invoke = (action, payload = {}) =>
    evaluate(shell, 'window.sapifortis.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(payload) + ')', 8_000);
  assert.ok(await until(() => evaluate(shell, 'Boolean(window.sapifortis?.invoke)'), 8_000));
  report.runtime = await invoke('runtime.info');
  assert.ok(await until(async () => {
    try { return await invoke('browser.workspaces.list'); }
    catch (error) {
      if (!/workspace to finish opening/u.test(error.message)) throw error;
      return undefined;
    }
  }, 12_000), 'The disposable browser workspace did not become ready.');
  await hidden(invoke, 'initial');
  assert.equal((await invoke('prefs.read')).locale, null, 'Expected a fresh disposable profile.');
  await invoke('prefs.update', { values: { locale: 'en-US' } });
  if (localOnly) report.live.status = 'not-requested';
  else try { await runPublic(invoke); }
  catch (error) {
    if (error instanceof NativeWindowVisible) throw error;
    report.live.status = 'error'; report.live.error = error.message;
  }
  trace('live-outcome', { status: report.live.status, advancedSeconds: report.live.advancedSeconds });
  try { await runLocal(invoke, fixtureOrigin); }
  catch (error) {
    if (error instanceof NativeWindowVisible) throw error;
    report.fixture.status = 'error'; report.fixture.error = error.message;
  }
  const fullscreenVerified = result => result?.startedInactive && result?.input &&
    result.joint && result.exit && result.nativeStayedWindowed && result.finalDom === false && result.finalBrowser === false;
  report.qualifiedFullscreen = {
    fixture: Boolean(fullscreenVerified(report.fixture.fullscreen) &&
      report.fixture.fullscreen.events.some(event => event.active) &&
      report.fixture.fullscreen.events.some(event => event.active === false) &&
      report.fixture.fullscreen.fixtureRequest?.trusted && report.fixture.fullscreen.fixtureRequest?.activation),
    live: localOnly ? null : Boolean(fullscreenVerified(report.live.fullscreen)),
  };
  const localPassed = report.fixture.status === 'play-pause-seek-passed' &&
    (!strictFullscreen || fullscreenVerified(report.fixture.fullscreen));
  const livePassed = localOnly || (report.live.status === 'playback-passed' &&
    (!strictFullscreen || fullscreenVerified(report.live.fullscreen)));
  report.passed = Boolean(localPassed && livePassed);
  process.exitCode = report.passed ? 0 : 1;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  if (child && !exited && browserSocket) {
    const browser = await connect(browserSocket).catch(() => undefined);
    if (browser) await Promise.race([browser('Browser.close').catch(() => undefined), delay(900)]);
  }
  if (child && !exited) await Promise.race([childExit, delay(3_000)]);
  if (child && !exited) {
    child.kill();
    await Promise.race([childExit, delay(2_000)]);
  }
  for (const socket of sockets) socket.close();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  if (path.dirname(scratch) === os.tmpdir() && path.basename(scratch).startsWith('sapifortis-media-test-')) {
    await rm(scratch, { recursive: true, force: true, maxRetries: 2 });
  }
  report.finishedAt = new Date().toISOString();
  if (report.error) trace('test-error', { error: report.error });
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  await writeFile(path.join(evidence, 'events.jsonl'), textEvidence.join('\n') + '\n');
  console.log(JSON.stringify({ report: path.join(evidence, 'result.json'), passed: report.passed,
    live: report.live.status, liveFullscreen: report.live.fullscreen?.joint,
    fixture: report.fixture.status, fixtureFullscreen: report.fixture.fullscreen?.joint, error: report.error }));
}
