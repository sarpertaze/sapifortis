import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const browserPaths = {
  chrome: join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  edge: join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  brave: join(process.env.ProgramFiles ?? 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
};

export async function until(read, accept, label, timeout = 20000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    try {
      const value = await read();
      if (accept(value)) return value;
    } catch (error) {
      if (performance.now() + 125 >= end) throw new Error(label, { cause: error });
    }
    await delay(125);
  }
  throw new Error(label);
}

export class CdpConnection {
  static async connect(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('CDP must stay on loopback');
    const socket = new WebSocket(parsed);
    await Promise.race([once(socket, 'open'), delay(5000, undefined, { ref: false }).then(() => { throw new Error('CDP connection timed out'); })]);
    return new CdpConnection(socket);
  }

  #next = 0;
  #pending = new Map();

  constructor(socket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const request = this.#pending.get(message.id);
      if (!request) return;
      clearTimeout(request.timer);
      this.#pending.delete(message.id);
      if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
      else request.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const { reject, timer } of this.#pending.values()) {
        clearTimeout(timer);
        reject(new Error('CDP connection closed'));
      }
      this.#pending.clear();
    });
  }

  call(method, params = {}, sessionId, timeout = 30000) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP connection is not open'));
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.#pending.set(id, { method, resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params, sessionId })); }
      catch (error) { clearTimeout(timer); this.#pending.delete(id); reject(error); }
    });
  }

  async evaluate(sessionId, expression) {
    const { result, exceptionDetails } = await this.call('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result?.value;
  }

  close() { this.socket.close(); }
}

export async function assertsHiddenPackage(executable) {
  const archive = join(dirname(resolve(executable)), 'resources', 'app.asar');
  const switchName = Buffer.from('--hidden-test-window');
  let preceding = Buffer.alloc(0);
  for await (const chunk of createReadStream(archive)) {
    const range = Buffer.concat([preceding, chunk]);
    if (range.includes(switchName)) return;
    preceding = range.subarray(-(switchName.length - 1));
  }
  throw new Error('Sapifortis package predates its disposable hidden-window test mode.');
}

export async function launchBrowser(name, executable, firstUrl, { width = 1280, height = 850, appArguments = [], headless = false } = {}) {
  const application = name === 'sapifortis';
  if (application && headless) await assertsHiddenPackage(executable);
  const parent = await realpath(tmpdir());
  const profile = await mkdtemp(join(parent, `sapifortis-benchmark-${name}-`));
  const args = ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'];
  if (!application) args.push(`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    `--window-size=${width},${height}`, '--window-position=12,32', ...(headless ? ['--headless=new'] : []), firstUrl);
  else args.unshift(...appArguments, '--temporary-profile', '--locale=en-US', ...(headless ? ['--hidden-test-window'] : []), `--open=${firstUrl}`);
  const child = spawn(resolve(executable), args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: headless });
  let errors = '';
  let launchFailure;
  child.on('error', (error) => { launchFailure = error; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { errors = (errors + chunk).slice(-20000); });
  let connection;
  try {
    const endpoint = await until(async () => {
      if (launchFailure) throw launchFailure;
      const reported = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/u.exec(errors)?.[1];
      if (reported || application) return reported;
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/u);
      return /^\d+$/u.test(port) && path.startsWith('/devtools/browser/') ? `ws://127.0.0.1:${port}${path}` : undefined;
    }, Boolean, `${name} did not expose an isolated local benchmark endpoint`, 12000);
    connection = await CdpConnection.connect(endpoint);
    const version = await connection.call('Browser.getVersion');
    return {
      name, child, profile, connection, version, machineConcurrency: availableParallelism(),
      async close() {
        await connection.call('Browser.close').catch(() => undefined);
        connection.close();
        if (child.exitCode === null) await Promise.race([once(child, 'exit'), delay(4000)]);
        if (child.exitCode === null) child.kill();
        const target = await realpath(profile);
        if (dirname(target) === parent && basename(target).startsWith(`sapifortis-benchmark-${name}-`)) {
          await rm(target, { recursive: true, force: true, maxRetries: 3 });
        }
      },
    };
  } catch (error) {
    connection?.close();
    if (child.exitCode === null) child.kill();
    const target = await realpath(profile);
    if (dirname(target) === parent && basename(target).startsWith(`sapifortis-benchmark-${name}-`)) {
      await rm(target, { recursive: true, force: true, maxRetries: 3 });
    }
    throw new Error(`${name} launch failed. ${errors.slice(-1000)}`, { cause: error });
  }
}

export async function pageSession(browser, predicate, timeout = 18000) {
  const target = await until(async () => {
    const { targetInfos } = await browser.connection.call('Target.getTargets');
    return targetInfos.find((item) => item.type === 'page' && predicate(item));
  }, Boolean, `${browser.name} page target did not become available`, timeout);
  const { sessionId } = await browser.connection.call('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  return { sessionId, target };
}

export async function prepareSapifortis(browser, viewport, initialUrl) {
  const shell = await pageSession(browser, ({ url }) => url.startsWith('sapifortis://app/'));
  await until(() => browser.connection.evaluate(shell.sessionId, 'typeof window.sapifortis?.invoke'), (value) => value === 'function',
    'The packaged Sapifortis bridge did not start');
  const invoke = (action, payload = {}) => browser.connection.evaluate(shell.sessionId,
    `window.sapifortis.invoke(${JSON.stringify(action)},${JSON.stringify(payload)})`);
  await until(() => invoke('browser.state'), (value) => Array.isArray(value?.tabs), 'The Sapifortis tab controller did not start');
  await browser.connection.evaluate(shell.sessionId, 'document.querySelector(".onboarding-scrim button.primary")?.click()');
  await until(() => browser.connection.evaluate(shell.sessionId, '!!document.querySelector(".onboarding-scrim")'), (visible) => !visible,
    'Sapifortis language onboarding did not finish');
  if (viewport) {
    const state = await until(() => invoke('browser.state'), (value) => value?.url === initialUrl && !value.loading,
      'The Sapifortis startup fixture did not finish navigation.');
    if (state.windowVisible !== false) throw new Error('The package did not confirm a hidden Sapifortis window.');
    await invoke('browser.viewport', viewport);
  }
  return { shell, invoke };
}
