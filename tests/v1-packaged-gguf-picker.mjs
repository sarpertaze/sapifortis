import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { disposableDirectory, removeDisposable, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, source, output] = process.argv.slice(2);
assert.ok(executable && source && output, 'Pass an unpacked Sapifortis executable, verified GGUF and JSON output.');
const execute = promisify(execFile);
const dir = await disposableDirectory();
const selected = join(dir, 'sapifortis-import-fixture.gguf');
const expected = '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d';
let browser;
const report = { nativePicker: false, managedCopy: false, sha256: expected };

async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

try {
  assert.equal(await fingerprint(resolve(source)), expected);
  await copyFile(resolve(source), selected);
  browser = await launchPackagedFixture(executable, ['--proxy-server=http://127.0.0.1:9']);
  report.executable = browser.executable;
  report.executableSha256 = await fingerprint(browser.executable);
  report.archiveSha256 = await fingerprint(join(dirname(browser.executable), 'resources', 'app.asar'));
  const invoke = action => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`);
  const read = () => browser.evaluate('window.sapifortis.getState()');
  await until(async () => (await read()).windowVisible, 'owned test desktop window');
  assert.ok((await invoke({ type: 'language:select', locale: 'en-US' })).ok);
  assert.ok((await invoke({ type: 'panel', panel: 'ai-models' })).ok);
  const click = label => browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('main button')].find(item => item.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`);
  await until(() => click('Local Models'), 'normal local model panel');
  await until(() => click('Import local GGUF'), 'normal model picker button');
  try {
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      fileURLToPath(new URL('./browser-bookmarks-dialog.ps1', import.meta.url)), '-BrowserPid', String(browser.pid),
      '-Operation', 'open', '-File', selected, '-ModelFixture'], { windowsHide: true, timeout: 18_000, encoding: 'utf8' });
    assert.match(stdout, /Verified native browser file dialog accepted the fixture/u);
  } catch (error) {
    const detail = String(error.stderr ?? '').match(/could not be operated \(([^.]+)\)/u)?.[1];
    throw new Error(`The owned native GGUF picker did not accept the fixture.${detail ? ' ' + detail : ''}`);
  }
  report.nativePicker = true;
  const id = `local-${expected}`;
  const imported = await until(async () => (await read()).ai.models.find(model => model.id === id && model.state === 'installed'),
    'imported local model registered', 45_000);
  assert.equal(imported.integrity, 'local-fingerprint');
  assert.equal(imported.sha256, expected);
  assert.equal(imported.architecture, 'llama');
  const managed = join(browser.profile, 'ai', 'models', `${id}.gguf`);
  assert.equal(await fingerprint(managed), expected);
  assert.equal((await stat(managed)).size, (await stat(selected)).size);
  assert.equal(await fingerprint(selected), expected);
  report.managedCopy = true;
  report.localId = id;
  report.modelInferenceEnabled = (await read()).ai.enabled;
  assert.equal(report.modelInferenceEnabled, false);
  console.log('PASS native GGUF picker, correct managed copy, local SHA-256 evidence, and AI still disabled.');
} catch (error) {
  report.failure = error.message;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  const destination = resolve(output);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
  try { await browser?.close(); } finally { await removeDisposable(dir); }
}
