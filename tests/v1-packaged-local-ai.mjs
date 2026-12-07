import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, link, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';
import { modelRegistry } from '../src/main/ai/registry.ts';

const [executable, fixtureDirectory, outputArg, ...selected] = process.argv.slice(2);
assert.ok(executable && fixtureDirectory && outputArg, 'Run with the unpacked EXE, verified model files and a JSON evidence path.');
const output = resolve(outputArg);
const exerciseThinkingGuard = selected.includes('--thinking-guard');
const exerciseThinking = selected.includes('--thinking');
const exerciseLocales = selected.includes('--core-locales');
const exerciseVulkan = selected.includes('--vulkan');
const exerciseVulkanFallback = selected.includes('--vulkan-fallback');
const runtimeLimits = (exerciseVulkan || exerciseVulkanFallback) ? { followProfile: false, context: 1024 } : {};
const requestedModels = selected.filter(option => !['--thinking', '--thinking-guard', '--core-locales', '--vulkan', '--vulkan-fallback'].includes(option));
const ids = requestedModels.length ? requestedModels : Object.keys(modelRegistry).filter(id => id !== 'ultra');
assert.ok(ids.every(id => Object.hasOwn(modelRegistry, id)), 'Unknown official model.');
assert.ok(!(exerciseThinking || exerciseThinkingGuard) || ids.includes('pro'), 'The Thinking check requires the Pro fixture.');
assert.ok(!(exerciseVulkan && exerciseVulkanFallback), 'Use separate intact and intentionally incomplete bundle fixtures.');
assert.ok(!(exerciseVulkan || exerciseVulkanFallback) || ids.includes('pro'), 'The Vulkan checks require the Pro fixture.');
const execute = promisify(execFile);
const omittedVulkanFile = join('resources', 'ai', 'vulkan', 'ggml-vulkan.dll');
let incompletePackage;

async function removeIncompletePackage() {
  if (incompletePackage && dirname(incompletePackage) === resolve(tmpdir()) &&
    basename(incompletePackage).startsWith('sapifortis-fallback-package-')) {
    await rm(incompletePackage, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}

async function launchOwnedFixture() {
  if (!exerciseVulkanFallback) return launchPackagedFixture(executable);
  const original = await realpath(executable);
  const source = dirname(original);
  const omit = join(source, omittedVulkanFile);
  assert.ok((await lstat(omit)).isFile(), 'Fallback test needs the complete original Vulkan package.');
  incompletePackage = await mkdtemp(join(tmpdir(), 'sapifortis-fallback-package-'));
  try {
    await cp(source, incompletePackage, { recursive: true, filter: file => file !== omit });
    await assert.rejects(lstat(join(incompletePackage, omittedVulkanFile)), { code: 'ENOENT' });
    return await launchPackagedFixture(join(incompletePackage, basename(original)));
  } catch (error) {
    await removeIncompletePackage();
    throw error;
  }
}

const browser = await launchOwnedFixture();
const reports = [];
const settings = `window.sapifortis.getState().then(snapshot => ({ windowVisible: snapshot.windowVisible, panel: snapshot.panel,
  version: snapshot.version, pressure: snapshot.memory?.pressure, policy: snapshot.settings.memoryMode, ai: snapshot.ai,
  active: snapshot.activeTabId }))`;
const snapshot = () => browser.evaluate(settings);
const dispatch = (action, timeout) => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`, timeout);
const stateFor = async id => (await snapshot()).ai.models.find(model => model.id === id);
const resources = join(dirname(browser.executable), 'resources');
const workerPath = join(resources, 'ai', 'sapifortis-ai.exe');

async function digest(file) {
  const result = createHash('sha256');
  for await (const chunk of createReadStream(file)) result.update(chunk);
  return result.digest('hex');
}

async function workerProcess() {
  const result = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter "(Name = 'sapifortis-ai.exe' OR Name = 'sapifortis-ai-vulkan.exe') AND ParentProcessId = ${browser.pid}" | ` +
    'Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress'], { windowsHide: true, timeout: 8_000 });
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}

async function waitForVisibleState() {
  await until(async () => (await snapshot()).windowVisible, 'packaged test window visible to its own desktop');
}

async function respond(request) {
  await waitForVisibleState();
  const response = await browser.evaluate(`(async () => {
    const request = ${JSON.stringify({ type: 'ai:run', ...request })};
    const chunks = [];
    const started = performance.now();
    let firstTokenMs = null;
    const unsubscribe = window.sapifortis.onAiToken(token => {
      if (token.requestId === request.requestId) {
        firstTokenMs ??= performance.now() - started;
        chunks.push(token.text);
      }
    });
    try { return { result: await window.sapifortis.invoke(request), firstTokenMs, elapsedMs: performance.now() - started, chunks }; }
    finally { unsubscribe(); }
  })()`, 180_000);
  assert.ok(response.result.ok, JSON.stringify({ result: response.result, window: (await snapshot()).windowVisible }));
  assert.equal(response.result.ai.model, request.model);
  if (request.generationMode === 'thinking') {
    assert.deepEqual(response.chunks, [], 'Thinking must only deliver its completed response');
    assert.equal(response.result.ai.generation?.mode, 'thinking');
  } else if (request.task === 'assistant') {
    assert.ok(response.chunks.length > 0);
    assert.equal(response.chunks.join(''), response.result.ai.text);
  }
  return response;
}

async function verifyModel(id) {
  const spec = modelRegistry[id];
  const observed = await stateFor(id);
  assert.equal(observed.sha256, spec.sha256);
  assert.equal(observed.state, 'installed');
  await waitForVisibleState();
  const report = { id, sha256: spec.sha256, sizeBytes: spec.sizeBytes, revision: spec.revision };
  reports.push(report);
  const started = performance.now();
  const load = await dispatch({ type: 'ai:model', operation: 'load', id }, 60_000);
  report.loadMs = Math.round(performance.now() - started);
  assert.ok(load.ok, JSON.stringify({ load, ai: (await snapshot()).ai.allowed }));
  const ready = await snapshot();
  assert.equal(ready.ai.backend, 'cpu');
  assert.equal(ready.ai.offloadedLayers, 0);
  const worker = await workerProcess();
  assert.ok(!Array.isArray(worker) && worker?.ExecutablePath);
  assert.equal((await realpath(worker.ExecutablePath)).toLowerCase(), (await realpath(workerPath)).toLowerCase());
  report.backend = ready.ai.backend;
  report.offloadedLayers = ready.ai.offloadedLayers;
  report.ownedWorkerProcessId = worker.ProcessId;

  const task = id === 'nano' ? 'control' : 'assistant';
  const prompt = task === 'control' ? 'Open browser settings.' : 'What is the capital of France? Answer briefly.';
  const requestId = randomUUID();
  const response = await respond({ requestId, task, prompt, model: id, generationMode: 'fast' });
  report.response = response;
  if (task === 'control') {
    assert.equal(response.result.ai.suggestion, 'settings');
    assert.equal((await snapshot()).panel, 'browse');
    assert.ok((await dispatch({ type: 'ai:apply', requestId })).ok);
    await until(async () => (await snapshot()).panel === 'settings', 'explicit typed proposal applied');
    assert.ok((await dispatch({ type: 'panel', panel: 'browse' })).ok);
    report.explicitProposalApplied = true;
  }
  if (exerciseLocales) {
    const cases = task === 'control'
      ? [['tr', 'Tarayıcı ayarlarını aç.', 'settings'], ['sv', 'Öppna webbläsarens inställningar.', 'settings']]
      : [['tr', 'Türkiye’nin başkenti neresidir? Kısaca cevapla.', 'Ankara'], ['sv', 'Vad heter Sveriges huvudstad? Svara kort.', 'Stockholm']];
    report.multilingual = [];
    try {
      for (const [language, input, expected] of cases) {
        assert.ok((await dispatch({ type: 'ai:settings', patch: { responseLanguage: language } })).ok);
        try {
          const trial = await respond({ requestId: randomUUID(), task, prompt: input, model: id, generationMode: 'fast' });
          const answer = task === 'control' ? trial.result.ai.suggestion : trial.result.ai.text;
          const observed = typeof answer === 'string' && answer.includes(expected);
          report.multilingual.push({ language, expected, observed, trial });
        } catch (error) {
          report.multilingual.push({ language, expected, observed: false, error: error.message });
        }
      }
    } finally { await dispatch({ type: 'ai:settings', patch: { responseLanguage: 'auto' } }); }
  }
  const unload = await dispatch({ type: 'ai:model', operation: 'unload', id });
  assert.ok(unload.ok);
  await until(async () => (await workerProcess()) === null, 'packaged CPU worker unload', 12_000);
  report.unloaded = true;

  if (exerciseThinkingGuard && id === 'pro') {
    await waitForVisibleState();
    const request = { type: 'ai:run', task: 'assistant', prompt, model: id };
    const unsupported = await dispatch({ ...request, model: 'auto', requestId: randomUUID(), generationMode: 'thinking' });
    assert.equal(unsupported.ok, false);
    assert.match(unsupported.message, /Thinking requires Pro AI/i);
    assert.equal(await workerProcess(), null);
    assert.ok((await dispatch({ type: 'ai:settings', patch: { generationMode: 'thinking' } })).ok);
    try {
      const defaultResponse = await respond({ ...request, requestId: randomUUID() });
      assert.deepEqual(defaultResponse.result.ai.generation, { mode: 'fast', thinkingBudgetReached: false });
      report.thinkingGuard = { unsupported, defaultMode: defaultResponse.result.ai.generation };
    } finally { await dispatch({ type: 'ai:settings', patch: { generationMode: 'fast' } }); }
  }

  if ((exerciseVulkan || exerciseVulkanFallback) && id === 'pro') {
    assert.equal((await snapshot()).ai.vulkanBundlePresent, true);
    const configure = await dispatch({ type: 'ai:settings', patch: { preferredBackend: 'vulkan' } });
    const operation = { configure };
    report.vulkanOperations = operation;
    assert.ok(configure.ok, `Configure Vulkan: ${JSON.stringify(configure)}`);
    try {
      operation.load = await dispatch({ type: 'ai:model', operation: 'load', id }, 60_000);
      const state = (await snapshot()).ai;
      operation.state = { allowed: state.allowed, model: state.models.find(model => model.id === id)?.state,
        backend: state.backend, offloadedLayers: state.offloadedLayers };
      assert.ok(operation.load.ok, `Load Vulkan preference: ${JSON.stringify(operation)}`);
      const expectedBackend = exerciseVulkanFallback ? 'cpu' : 'vulkan';
      assert.equal(state.backend, expectedBackend);
      assert.equal(state.offloadedLayers > 0, !exerciseVulkanFallback);
      const child = await workerProcess();
      const expectedWorker = exerciseVulkanFallback ? workerPath : join(resources, 'ai', 'vulkan', 'sapifortis-ai-vulkan.exe');
      assert.equal((await realpath(child.ExecutablePath)).toLowerCase(), (await realpath(expectedWorker)).toLowerCase());
      const response = await respond({ requestId: randomUUID(), task: 'assistant', prompt, model: id, generationMode: 'fast' });
      assert.deepEqual(response.result.ai.inferenceBackend,
        { effective: expectedBackend, offloadedLayers: state.offloadedLayers, fallback: exerciseVulkanFallback });
      assert.match(response.result.ai.text, /\bparis\b/i);
      operation.unload = await dispatch({ type: 'ai:model', operation: 'unload', id });
      assert.ok(operation.unload.ok, `Unload Pro: ${JSON.stringify(operation.unload)}`);
      await until(async () => (await workerProcess()) === null, 'packaged Pro worker unload', 12_000);
      report[exerciseVulkanFallback ? 'vulkanFallback' : 'vulkan'] = {
        workerSha256: await digest(expectedWorker), response, unloaded: true,
      };
    } finally { await dispatch({ type: 'ai:settings', patch: { preferredBackend: 'cpu' } }); }
  }

  if (exerciseThinking && id === 'pro') {
    report.thinking = [];
    try {
      const trials = [
        ['en-US', 'A shelf has 9 folders and another has 6. Two folders are removed. How many are left? Return only the number.', /^13[.!]?$/u],
        ['tr', 'Mete kitap okudu. Elif resim çizdi. Kim resim çizdi? Sadece adı yaz.', /^Elif[.!]?$/iu],
        ['sv', 'Elsas kopp är röd och Nils kopp är blå. Vilken färg har Nils kopp? Svara bara med färgen.', /^blå[.!]?$/iu],
      ];
      for (const [language, input, answer] of trials) {
        assert.ok((await dispatch({ type: 'ai:settings', patch: { maxTokens: 128, responseLanguage: language } })).ok);
        const trial = await respond({ requestId: randomUUID(), task, prompt: input, model: id, generationMode: 'thinking' });
        report.thinking.push({ language, trial });
        assert.match(trial.result.ai.text.trim(), answer);
      }
    } finally {
      await dispatch({ type: 'ai:settings', patch: { maxTokens: 48, responseLanguage: 'auto' } });
    }
  }

  if (id === 'nano') {
    await waitForVisibleState();
    const cancelId = randomUUID();
    const cancelling = dispatch({ type: 'ai:run', requestId: cancelId, task, prompt, model: id }, 30_000);
    await until(async () => ['loading', 'running'].includes((await stateFor(id)).state), 'active packaged request');
    const cancel = await dispatch({ type: 'ai:cancel', requestId: cancelId });
    assert.ok(cancel.ok);
    assert.equal((await cancelling).ok, false);
    assert.equal((await dispatch({ type: 'ai:apply', requestId: cancelId })).ok, false);
    await until(async () => (await workerProcess()) === null, 'cancelled packaged worker exit', 12_000);
    report.cancelAndInvalidateProposal = true;

    assert.ok((await dispatch({ type: 'ai:model', operation: 'load', id }, 60_000)).ok);
    const failedWorker = await workerProcess();
    assert.ok(!Array.isArray(failedWorker) && failedWorker?.ProcessId);
    assert.equal((await realpath(failedWorker.ExecutablePath)).toLowerCase(), (await realpath(workerPath)).toLowerCase());
    process.kill(failedWorker.ProcessId, 'SIGKILL');
    await until(async () => (await stateFor(id)).state === 'installed', 'packaged model state recovered after worker exit');
    assert.equal(await workerProcess(), null);
    const recovered = await respond({ requestId: randomUUID(), task, prompt, model: id, generationMode: 'fast' });
    assert.equal(recovered.result.ai.suggestion, 'settings');
    assert.ok((await dispatch({ type: 'ai:model', operation: 'unload', id })).ok);
    await until(async () => (await workerProcess()) === null, 'restarted packaged worker unloaded', 12_000);
    report.workerExitAndRestart = { previousPid: failedWorker.ProcessId, suggestion: recovered.result.ai.suggestion, unloaded: true };
  }
}

try {
  const launchHash = await digest(browser.executable);
  const initialized = await snapshot();
  assert.equal(initialized.ai.enabled, false);
  assert.equal(await workerProcess(), null);
  const modelRoot = join(browser.profile, 'ai', 'models');
  await mkdir(modelRoot, { recursive: true });
  for (const id of ids) {
    const model = modelRegistry[id];
    const source = resolve(fixtureDirectory, `${id}.gguf`);
    const evidence = await lstat(source);
    assert.ok(evidence.isFile() && !evidence.isSymbolicLink());
    assert.equal(evidence.size, model.sizeBytes);
    assert.equal(await digest(source), model.sha256);
    await link(source, join(modelRoot, `${id}-${model.sha256}.gguf`));
  }
  assert.ok((await dispatch({ type: 'ai:settings', patch: { enabled: true, onboarded: true, maxTokens: 48, threads: 4, ...runtimeLimits } })).ok);
  await until(async () => {
    const state = await snapshot();
    return ids.every(id => state.ai.models.some(model => model.id === id && model.state === 'installed'));
  }, 'verified artifacts in packaged model store', 90_000);
  assert.ok((await dispatch({ type: 'ai:component', task: 'control', enabled: true })).ok);
  for (const id of ids) {
    try { await verifyModel(id); }
    catch (error) {
      const report = reports.find(entry => entry.id === id);
      if (report) Object.assign(report, { error: error.message, errorStack: error.stack });
      else reports.push({ id, error: error.message, errorStack: error.stack });
      await dispatch({ type: 'ai:model', operation: 'unload', id }).catch(() => {});
    }
  }
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify({ executable: browser.executable, executableSha256: launchHash,
    archiveSha256: await digest(join(resources, 'app.asar')), workerSha256: await digest(workerPath),
    runtime: browser.runtime, productVersion: initialized.version, effectiveResourcePolicy: initialized.policy,
    runtimeLimits,
    incompletePackageFixture: exerciseVulkanFallback ? { originalExecutable: await realpath(executable), omittedVulkanFile } : undefined,
    aiDisabledAndWorkerAbsentAtStartup: true, reports }, null, 2) + '\n');
  console.log(JSON.stringify(reports.map(({ id, error, unloaded, cancelAndInvalidateProposal, multilingual }) => ({
    id, error, unloaded, cancelAndInvalidateProposal,
    failedLocales: multilingual?.filter(trial => !trial.observed).map(trial => trial.language),
  }))));
  if (reports.some(entry => entry.error || entry.multilingual?.some(trial => !trial.observed))) process.exitCode = 1;
} finally {
  try { await browser.close(); } finally { await removeIncompletePackage(); }
}
