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
const processUnderTest = spawn(
  packagedExecutable ?? path.join(root, '.cache', 'electron', electron, 'electron.exe'),
  [
    ...(packagedExecutable ? [] : [root]),
    '--temporary-profile',
    '--hidden-test-window',
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
);
let endpoint,
  browserUrl,
  output = '';
const sockets = [];

const fixture = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end('<!doctype html><title>Settings layout fixture</title><h1>Visible after settings close</h1>');
});

processUnderTest.stderr.on('data', (data) => {
  output = (output + data.toString()).slice(-8000);
  const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/.exec(output);
  if (match) {
    browserUrl = match[1];
    endpoint = 'http://127.0.0.1:' + match[2];
  }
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
  await new Promise((resolve, reject) => {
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
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        awaited.delete(id);
        reject(Error(method + ' timed out'));
      }, 4000);
      awaited.set(id, (message) => {
        clearTimeout(timer);
        awaited.delete(id);
        if (message.error) reject(Error(message.error.message));
        else resolve(message.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };
}

try {
  await until('debug port', () => endpoint);
  const target = await until('trusted target', async () =>
    (await fetch(endpoint + '/json/list').then((r) => r.json())).find((t) => t.url === 'sapifortis://app/index.html'),
  );
  const send = await cdp(target.webSocketDebuggerUrl);
  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails)
      throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  };
  const click = async (selector, label) => {
    await until(selector, () =>
      evaluate(`(() => {
      const label = ${JSON.stringify(label ?? null)};
      const control = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(element => label === null || element.textContent.trim() === label);
      if (!(control instanceof HTMLElement) || control.matches(":disabled")) return false;
      control.scrollIntoView({ block: "nearest" });
      control.click();
      return true;
    })()`),
    );
  };
  const invoke = (action, payload = {}) =>
    evaluate('window.sapifortis.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(payload) + ')');
  await until('native hidden test surface', () =>
    evaluate('window.sapifortis?.invoke("browser.state").then(state => state.windowVisible === false)'),
  );
  await until('language choices', () => evaluate('document.querySelectorAll(".onboard-choices button").length === 3'));
  await click('.onboard-choices button[lang="en-US"]');
  await click('.onboarding button.primary');
  await until('Home', () => evaluate('document.querySelector(".hero h1")?.textContent === "Sapifortis"'));
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + fixture.address().port;
  for (let i = 0; i < 10; ++i) {
    await invoke(i ? 'browser.open' : 'browser.navigate', { url: site + '/local-' + i });
    await until('local page', async () => {
      const state = await invoke('browser.state');
      return state.url === site + '/local-' + i && !state.loading;
    });
  }
  const browser = await cdp(browserUrl);
  const snapshot = async () => ({
    at: Date.now(),
    tabs: (await invoke('browser.state')).tabs.length,
    processes: (await browser('SystemInfo.getProcessInfo')).processInfo.map(({ id, type, cpuTime }) => ({
      id,
      type,
      cpuTime,
    })),
    shellUsed: (await send('Runtime.getHeapUsage')).usedSize,
  });
  const samples = [await snapshot()];
  for (let i = 0; i < 12; ++i) {
    await wait(10000);
    samples.push(await snapshot());
  }
  assert.ok(samples.every((x) => x.tabs === 10));
  const file = 'privacy-120s-' + (packagedExecutable ? 'reference' : 'source') + '.json';
  await writeFile(path.join(dir, file), JSON.stringify(samples, null, 2));
  console.log(file, samples.at(-1).at - samples[0].at);
} finally {
  fixture.close();
  if (browserUrl) {
    const browser = await cdp(browserUrl).catch(() => undefined);
    if (browser) await Promise.race([browser('Browser.close').catch(() => {}), wait(900)]);
  }
  for (const socket of sockets) socket.close();
  if (processUnderTest.exitCode === null) processUnderTest.kill();
}
