import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { lstat, realpath, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { chromeUrl, disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';

const execute = promisify(execFile);

export function connectCdp(url, port) {
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, `ws://127.0.0.1:${port}`);
  assert.ok(endpoint.pathname.startsWith('/devtools/'));
  const socket = new WebSocket(endpoint);
  const pending = new Map();
  let sequence = 0;
  const connected = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local CDP connection timed out.')), 5_000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Local CDP connection failed.')); }, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    pending.get(id)?.(error ? new Error(error.message) : null, result);
  });
  socket.addEventListener('close', () => {
    for (const finish of pending.values()) finish(new Error('Local CDP connection closed.'));
  });
  return {
    async send(method, params = {}, timeout = 6_000) {
      await connected;
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => pending.get(id)?.(new Error(`${method} timed out.`)), timeout);
        pending.set(id, (error, result) => {
          clearTimeout(timer);
          pending.delete(id);
          if (error) reject(error); else resolve(result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() { socket.close(); },
  };
}

export async function evaluateCdp(connection, expression, timeout) {
  const outcome = await connection.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeout);
  assert.ok(!outcome.exceptionDetails, outcome.result.description ?? 'CDP evaluation failed.');
  return outcome.result.value;
}

async function freePort() {
  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', resolve);
  });
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  return port;
}

export async function launchPackagedFixture(executableArg, extraArguments = [], { disposableLocalAppData } = {}) {
  const executable = await realpath(executableArg);
  assert.match(executable, /[\\/]Sapifortis\.exe$/i);
  let reusableRoot;
  if (disposableLocalAppData) {
    assert((await lstat(disposableLocalAppData)).isDirectory(), 'The isolated LOCALAPPDATA fixture must be an ordinary directory.');
    reusableRoot = await realpath(disposableLocalAppData);
    assert.equal(dirname(reusableRoot).toLowerCase(), (await realpath(tmpdir())).toLowerCase(), 'LOCALAPPDATA fixture must be directly under TEMP.');
    assert.match(basename(reusableRoot), /^sapifortis-test-[a-zA-Z0-9-]+$/u);
    assert(!extraArguments.some(argument => argument === '--temporary-profile' || argument.startsWith('--user-data-dir')),
      'The stable fixture must own all profile-related launch arguments.');
    const existingProfile = join(reusableRoot, 'Sapifortis');
    const existing = await lstat(existingProfile).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (existing) {
      assert(existing.isDirectory());
      assert.equal((await realpath(existingProfile)).toLowerCase(), existingProfile.toLowerCase());
    }
  }
  const directory = await disposableDirectory('benchmark');
  let child;
  let root;
  let shell;
  const close = async () => {
    try {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        await root?.send('Browser.close').catch(() => {});
        await until(() => child.exitCode !== null || child.signalCode !== null, 'dedicated browser close', 6_000).catch(async () => {
          await execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        });
      }
    } finally {
      shell?.close();
      root?.close();
      await removeDisposable(directory);
    }
  };
  try {
    const port = await freePort();
    const localJson = async route => {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(1000) });
      assert.ok(response.ok);
      return response.json();
    };
    const target = async url => {
      const targets = await localJson('/json/list').catch(() => []);
      return targets.find(item => item.type === 'page' && item.url === url);
    };
    const started = performance.now();
    const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      !['TEMP', 'TMP', ...(reusableRoot ? ['LOCALAPPDATA'] : [])].includes(name.toUpperCase())));
    if (reusableRoot) childEnv.LOCALAPPDATA = reusableRoot;
    const profileArguments = reusableRoot ? [`--user-data-dir=${join(directory, 'cdp-isolation')}`] : ['--temporary-profile'];
    child = spawn(executable, [...extraArguments, ...profileArguments, '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`], { env: { ...childEnv, TEMP: directory, TMP: directory }, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    const info = await until(() => localJson('/json/version').catch(() => null), 'loopback CDP');
    root = connectCdp(info.webSocketDebuggerUrl, port);
    assert.ok((await root.send('SystemInfo.getProcessInfo')).processInfo.some(row => row.type === 'browser' && row.id === child.pid));
    const runtime = await root.send('Browser.getVersion');
    const shellTarget = await until(() => target(chromeUrl), 'trusted shell');
    shell = connectCdp(shellTarget.webSocketDebuggerUrl, port);
    await until(() => evaluateCdp(shell, 'Boolean(window.sapifortis?.getState)').catch(() => null), 'trusted preload');
    let profile;
    if (reusableRoot) {
      profile = await realpath(join(reusableRoot, 'Sapifortis'));
      assert.equal(dirname(profile).toLowerCase(), reusableRoot.toLowerCase());
      assert((await lstat(join(profile, 'vault.sqlite'))).isFile(), 'The browser Vault must be inside the isolated fixture profile.');
    } else {
      const generated = (await readdir(directory, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && /^sapifortis-temporary-[a-zA-Z0-9]+$/.test(entry.name));
      assert.equal(generated.length, 1, 'The executable did not create exactly one owned disposable profile.');
      profile = join(directory, generated[0].name);
    }
    return { executable, port, pid: child.pid, process: child, profile, root, shell, runtime, started,
      target, close, evaluate: (expression, timeout) => evaluateCdp(shell, expression, timeout) };
  } catch (error) {
    await close();
    throw error;
  }
}
