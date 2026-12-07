import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === 'paired') {
  const pairedRunner = fileURLToPath(new URL('./paired-browser-comparison.mjs', import.meta.url));
  const paired = spawn(process.execPath, [pairedRunner, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => {
    paired.once('error', reject);
    paired.once('exit', (code) => resolve(code ?? 1));
  });
} else {
// Preserve the operator-driven startup, video, Speedometer and WebGL checks.
const browsers = {
  sapifortis: { name: 'Sapifortis', executable: process.env.SAPIFORTIS_COMPARISON_EXE ?? 'C:\\Program Files\\Sapifortis\\Sapifortis.exe' },
  edge: { name: 'Microsoft Edge', version: '158.0.4370.61', executable: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
  chrome: { name: 'Google Chrome', version: '158.0.8127.89', executable: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
};
const sites = [
  ['Wikipedia', 'https://en.wikipedia.org/wiki/Solar_System'],
  ['GitHub TypeScript', 'https://github.com/microsoft/TypeScript'],
  ['arXiv', 'https://arxiv.org/abs/1706.03762'],
  ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/'],
  ['MDN Array', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array'],
  ['Microsoft Learn', 'https://learn.microsoft.com/en-us/windows/'],
  ['NASA Solar System', 'https://science.nasa.gov/solar-system/'],
  ['OpenStreetMap', 'https://www.openstreetmap.org/'],
  ['Project Gutenberg', 'https://www.gutenberg.org/ebooks/1342'],
  ['RFC Editor', 'https://www.rfc-editor.org/rfc/rfc9110.html'],
];
const speedometer = 'https://browserbench.org/Speedometer3.1/';
const graphics = 'https://browserbench.org/MotionMark1.3.1/';
const aquarium = 'https://webglsamples.org/aquarium/aquarium.html';
const video = 'https://media.w3.org/2010/05/sintel/trailer.mp4';
const output = path.resolve('test-results/browser-comparison-operator-' + new Date().toISOString().replace(/[:.]/g, '-'));
const rawFile = path.join(output, 'raw.json');
const sampleScript = fileURLToPath(new URL('./browser-process-sample.ps1', import.meta.url));
const execute = promisify(execFile);
const profiles = new Map();
let current;

const data = {
  hardware: { os: os.release(), cpu: os.cpus()[0].model, logicalCpu: os.availableParallelism(), ramBytes: os.totalmem() },
  browsers, sites: Object.fromEntries(sites), speedometer, graphics, aquarium, video,
  started: new Date().toISOString(), runs: [],
};
await mkdir(output, { recursive: true });

const escape = (value) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const style = `
html{font:16px system-ui;color:#182339;background:#f1f5fa}
main{max-width:910px;margin:40px auto;padding:22px 28px;background:white;border:1px solid #c8d5e5;border-radius:13px}
h1{font-size:27px;letter-spacing:-.02em;margin:5px 0 12px}
h2{font-size:18px;margin:23px 0 10px}
p{margin:8px 0;color:#35425a}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 16px}
a,button{display:block;padding:10px 13px;border:1px solid #aabed7;border-radius:7px;background:#edf4fd;color:#13335a;font:inherit;text-decoration:none}
small{display:block;font-size:11px;color:#43576e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
video{display:block;max-width:100%;margin:15px auto;background:black}
`;
function document(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>${style}</style></head><body><main lang="tr">${body}</main></body></html>`;
}
const siteLinks = sites.map(([name, url], index) =>
  `<a href="${escape(url)}" target="_blank" rel="noopener"><b>${String(index + 1).padStart(2, '0')} ${escape(name)}</b><small>${escape(url)}</small></a>`).join('');
const paintSignal = `<script>
new PerformanceObserver((list, observer) => {
  const mark=list.getEntries().find(entry=>entry.name==='first-contentful-paint');
  if (!mark) return;
  observer.disconnect();
  fetch(location.pathname+'/ready', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({firstPaintMs:mark.startTime, innerWidth, innerHeight, devicePixelRatio, visibility:document.visibilityState, agent:navigator.userAgent})
  });
}).observe({type:'paint',buffered:true});
</script>`;

const home = (name) => document(`Tarayıcı testi • ${name}`, `
<h1>${escape(name)} · tarayıcı karşılaştırması</h1>
<p>Gerçek siteler aynı adres listesiyle açılır.</p>
<h2>Gerçek sayfalar</h2><div class="grid">${siteLinks}</div>
<h2>Performans</h2>
<div class="grid">
<a href="${speedometer}">Speedometer 3.1</a><a href="run-video">Sessiz video testi</a>
<a href="${graphics}">MotionMark 1.3.1</a><a href="${aquarium}">WebGL Aquarium</a>
</div>${paintSignal}`);

const videoTest = document('Tarayıcı testi · sessiz video', `
<h1>Sintel · sessiz video testi</h1><p>İlk kare ve 20 saniyelik oynatma ölçülür.</p>
<button id="start" type="button">20 saniyelik video testini başlat</button>
<video id="clip" width="854" height="480" muted playsinline preload="metadata" src="${video}"></video>
<p id="result" role="status">Başlatılmayı bekliyor.</p>
<script>
const player=document.getElementById('clip');
const button=document.getElementById('start');
const label=document.getElementById('result');
player.muted=true;
button.addEventListener('click', async () => {
  button.disabled=true;
  label.textContent='Video test ediliyor.';
  player.currentTime=0;
  const before=player.getVideoPlaybackQuality();
  const start=performance.now();
  let firstFrameMs=null, waiting=0;
  player.addEventListener('waiting',()=>{if(firstFrameMs!==null) waiting++});
  function finish() {
    player.pause();
    const end=player.getVideoPlaybackQuality();
    window.benchVideoResult={firstFrameMs,playedSeconds:player.currentTime,width:player.videoWidth,height:player.videoHeight,
      totalFrames:end.totalVideoFrames-before.totalVideoFrames,droppedFrames:end.droppedVideoFrames-before.droppedVideoFrames,
      waiting,elapsedMs:performance.now()-start};
    label.textContent=JSON.stringify(window.benchVideoResult);
  }
  function next(now, metadata) {
    if(firstFrameMs===null) firstFrameMs=performance.now()-start;
    if(metadata.mediaTime>=20) finish();
    else player.requestVideoFrameCallback(next);
  }
  try { await player.play(); player.requestVideoFrameCallback(next); }
  catch(error) { window.benchVideoResult={error:error.name,code:player.error?.code||null}; label.textContent=error.name; }
});
</script>`);

const server = createServer(async (req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname.split('/').filter(Boolean);
  const session = profiles.get(route[0]);
  if (!session || route[1] !== 'portal') return res.writeHead(404).end();
  if (req.method === 'POST' && route[2] === 'ready') {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4_096) return res.writeHead(413).end();
    }
    try {
      const result = JSON.parse(body);
      if (!session.ready && Number.isFinite(result.firstPaintMs)) {
        session.ready = { ...result, startToPaintSignalMs: performance.now() - session.started };
      }
    } catch {}
    return res.writeHead(204).end();
  }
  if (req.method !== 'GET') return res.writeHead(405).end();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(route[2] === 'run-video' ? videoTest : home(session.name));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const display = (value) => JSON.stringify(value);
const write = () => writeFile(rawFile, JSON.stringify(data, null, 2) + '\n');

async function sparePort() {
  const slot = createServer();
  await new Promise((resolve) => slot.listen(0, '127.0.0.1', resolve));
  const port = slot.address().port;
  await new Promise((resolve) => slot.close(resolve));
  return port;
}

async function start(browser, round) {
  if (current) throw Error('Close the previous test browser before starting one.');
  if (!Object.hasOwn(browsers, browser)) throw Error('Unknown test browser.');
  const temp = await mkdtemp(path.join(os.tmpdir(), 'sap-browser-compare-'));
  const probe = await sparePort();
  const token = randomUUID();
  const url = `${origin}/${token}/portal/`;
  const definitions = browsers[browser];
  const profileArgs = browser === 'sapifortis'
    ? ['--temporary-profile', `--open=${url}`]
    : [`--user-data-dir=${path.join(temp, 'profile')}`, '--guest', '--no-first-run', '--no-default-browser-check',
      '--window-size=1320,890', '--new-window', url];
  const entry = { browser, name: definitions.name, round, at: new Date().toISOString(), launcher: url, samples: {}, pages: {}, visits: {}, benchmarks: {} };
  const session = { browser, name: definitions.name, temp, probe, token, entry, started: performance.now() };
  profiles.set(token, session);
  current = session;
  const env = { ...process.env, TEMP: temp, TMP: temp };
  const args = [`--remote-debugging-port=${probe}`, '--remote-debugging-address=127.0.0.1', ...profileArgs];
  const child = session.child = spawn(definitions.executable, args, { env, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  data.runs.push(entry);
  console.log('OPEN', display({ browser, pid: child.pid, url, round }));
  const deadline = performance.now() + 10_000;
  while (!session.ready && performance.now() < deadline && child.exitCode === null) await delay(75);
  entry.startup = session.ready ?? null;
  console.log('STARTUP', display(entry.startup));
  await write();
}

const navigationExpression = `(() => {
 const nav=performance.getEntriesByType('navigation')[0];
 const paint=performance.getEntriesByName('first-contentful-paint')[0];
 return {url:location.href,title:document.title,ready:document.readyState,visibility:document.visibilityState,
  width:innerWidth,height:innerHeight,dpr:devicePixelRatio,responseStatus:nav?.responseStatus??null,
  responseStartMs:nav?.responseStart??null,interactiveMs:nav?.domInteractive??null,
  contentLoadedMs:nav?.domContentLoadedEventEnd??null,loadMs:nav?.loadEventEnd??null,
  firstContentfulPaintMs:paint?.startTime??null};
})()`;

async function evaluate(target, expression) {
  if (!target.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:')) throw Error('Unexpected debugger endpoint.');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const timer = setTimeout(() => {
      socket.close();
      reject(Error('Read-only page telemetry timed out.'));
    }, 3000);
    const finish = (error, payload) => {
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(payload);
    };
    socket.addEventListener('open', () => socket.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, throwOnSideEffect: false },
    })), { once: true });
    socket.addEventListener('error', () => finish(Error('Read-only debugger connection failed.')), { once: true });
    socket.addEventListener('message', (message) => {
      const result = JSON.parse(message.data);
      if (result.id !== 1) return;
      if (result.error || result.result?.exceptionDetails) finish(Error('The browser did not return the requested page metrics.'));
      else finish(null, result.result?.result?.value);
    });
  });
}

async function targets() {
  if (!current) throw Error('No active test browser.');
  const response = await fetch(`http://127.0.0.1:${current.probe}/json/list`, { signal: AbortSignal.timeout(3000) });
  const entries = await response.json();
  return entries.filter((entry) => entry.type === 'page');
}

async function pages(label) {
  const list = await targets();
  const observed = await Promise.all(list.map(async (target) => {
    try { return await evaluate(target, navigationExpression); }
    catch { return { url: target.url, title: target.title, unavailable: true }; }
  }));
  if (label) {
    current.entry.pages[label] = observed;
    await write();
  }
  console.log('PAGES', display(observed.map(({ url, title, ready, visibility, width, height, responseStatus, contentLoadedMs, firstContentfulPaintMs }) =>
    ({ url, title, ready, visibility, width, height, responseStatus, contentLoadedMs, firstContentfulPaintMs }))));
}

async function visit(index) {
  const site = sites[index - 1];
  if (!site) throw Error('Unknown page number.');
  const deadline = performance.now() + 10_000;
  let observation;
  do {
    const list = await targets();
    const tab = list.find((candidate) => candidate.url.startsWith(site[1]));
    if (tab) {
      try { observation = await evaluate(tab, navigationExpression); } catch {}
      if (observation?.visibility === 'visible' && observation.width > 0 &&
        observation.firstContentfulPaintMs !== null && observation.ready === 'complete') break;
    }
    await delay(250);
  } while (performance.now() < deadline);
  current.entry.visits[site[0]] = observation ?? { unavailable: true };
  await write();
  console.log('VISIT', site[0], display(current.entry.visits[site[0]]));
}

async function sample(label) {
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', sampleScript, '-RootId', String(current.child.pid), '-DelayMilliseconds', '850'], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024,
  });
  const samples = JSON.parse(stdout);
  const summary = {};
  for (const key of ['workingSet', 'privateResident', 'privateCommit']) {
    const values = samples.map(({ processes }) => processes.reduce((sum, p) => sum + p[key], 0) / 2 ** 20);
    summary[key + 'MiB'] = { median: median(values), min: Math.min(...values), max: Math.max(...values) };
  }
  const cpus = samples.slice(1).map((after, index) => {
    const before = samples[index];
    const pids = new Map(before.processes.map((p) => [p.pid, p.cpu100ns]));
    const change = after.processes.reduce((sum, p) => sum + (pids.has(p.pid) ? Math.max(0, p.cpu100ns - pids.get(p.pid)) : 0), 0);
    return (change / 10_000) / (after.elapsedMs - before.elapsedMs) * 100 / os.availableParallelism();
  });
  summary.cpuPercent = { median: median(cpus), min: Math.min(...cpus), max: Math.max(...cpus) };
  summary.processes = median(samples.map((row) => row.processes.length));
  current.entry.samples[label] = { summary, samples };
  await write();
  console.log('SAMPLE', label, display(summary));
}

async function measure(kind) {
  const list = await targets();
  const url = kind === 'speed' ? speedometer : kind === 'graphics' ? graphics : kind === 'aquarium' ? aquarium : current.entry.launcher + 'run-video';
  const target = list.find((entry) => entry.url.startsWith(url));
  if (!target) throw Error('The benchmark page was not found.');
  const expression = kind === 'video'
    ? 'window.benchVideoResult || {text: document.querySelector("#result")?.textContent, seconds: document.querySelector("video")?.currentTime}'
    : `({viewport:[innerWidth,innerHeight],visibility:document.visibilityState,title:document.title,
text:document.body.innerText.slice(0,4000)})`;
  const value = await evaluate(target, expression);
  current.entry.benchmarks[kind] = { url: target.url, at: new Date().toISOString(), value };
  await write();
  console.log('BENCHMARK', kind, display(value));
}

async function stop(allowEnd) {
  if (!current) return;
  const { child, temp, token } = current;
  if (child.exitCode === null && child.signalCode === null) {
    if (!allowEnd) throw Error('Close the test browser with Dator first.');
    child.kill();
    await delay(500);
  }
  profiles.delete(token);
  current = undefined;
  try {
    const resolved = await realpath(temp);
    const parent = await realpath(os.tmpdir());
    if (path.dirname(resolved).toLowerCase() !== parent.toLowerCase() ||
      !/^sap-browser-compare-[a-zA-Z0-9-]+$/.test(path.basename(resolved))) throw Error('Unexpected temporary profile location.');
    await rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  } catch (error) { console.log('PROFILE CLEANUP', error.message); }
}

const input = readline.createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
console.log('Benchmark driver ready', origin, rawFile);
try {
  if (process.argv[2]) await start(process.argv[2], 'primary');
  for await (const line of input) {
    const [command, value, parameter] = line.trim().split(/\s+/);
    if (!command) continue;
    try {
      if (command === 'start') await start(value, parameter || 'primary');
      else if (command === 'pages') await pages(value);
      else if (command === 'visit') await visit(Number(value));
      else if (command === 'sample' && value) await sample(value);
      else if (command === 'measure' && ['speed', 'video', 'graphics', 'aquarium'].includes(value)) await measure(value);
      else if (command === 'note' && value) { current.entry.note = line.trim().slice(5); await write(); }
      else if (command === 'startup') {
        if (current) throw Error('Close the current benchmark first.');
        for (let repetition = 1; repetition <= 3; repetition++) {
          const order = Object.keys(browsers);
          for (const name of [...order.slice(repetition - 1), ...order.slice(0, repetition - 1)]) {
            await start(name, `startup-${repetition}`);
            await stop(true);
          }
        }
      }
      else if (command === 'stop') await stop(value === 'test-process');
      else if (command === 'exit') break;
      else throw Error('Unknown command.');
    } catch (error) { console.log('ERROR', error.message); }
    console.log('DONE', command);
  }
} finally {
  await stop(true);
  input.close();
  process.stdin.pause();
  await new Promise((resolve) => server.close(resolve));
  await write();
}
}
