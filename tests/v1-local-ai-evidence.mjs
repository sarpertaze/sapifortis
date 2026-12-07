import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdtemp, rm } from 'node:fs/promises';
import { arch, cpus, freemem, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { LocalAiEngine } from '../src/main/ai/engine.ts';
import { modelRegistry } from '../src/main/ai/registry.ts';
import { InferenceWorker } from '../src/main/ai/worker.ts';

const input = process.argv[2];
if (!input || platform() !== 'win32' || arch() !== 'x64') throw new Error('Pass a directory with exact <tier>.gguf files on Windows x64.');
const source = resolve(input);
const cancellationOnly = process.argv.includes('--cancel-thinking-only');
const thinkingOnly = cancellationOnly || process.argv.includes('--thinking-only');
const localeOnly = process.argv.includes('--optional-locales');
assert.ok(!thinkingOnly || !localeOnly, 'Run the independent Thinking and locale fixtures separately.');
const selected = process.argv.slice(3).filter(argument => !['--thinking-only', '--cancel-thinking-only', '--optional-locales'].includes(argument));
const candidates = selected.length ? selected : thinkingOnly || localeOnly ? ['pro'] : Object.keys(modelRegistry).filter(id => id !== 'ultra');
assert.ok(candidates.every(id => Object.hasOwn(modelRegistry, id)), 'unknown model tier');
assert.ok(!thinkingOnly || (candidates.length === 1 && candidates[0] === 'pro'), 'Thinking is a Pro mode.');
const workerPath = fileURLToPath(new URL('../native/ai/sapifortis-ai.exe', import.meta.url));
const modelDir = await mkdtemp(join(tmpdir(), 'sapifortis-v1-models-'));
const runFile = promisify(execFile);
const originalFetch = globalThis.fetch;
const artifactEvidence = [];
const cases = [];
const failures = [];
const optionalLanguageProbes = [
  ['de', 'Das Heft ist blau. Welche Farbe hat es? Nur ein Wort.', /blau/i],
  ['fr', 'Le cahier est bleu. De quelle couleur est-il ? Réponds en un mot.', /bleu/i],
  ['es', 'El cuaderno es azul. ¿De qué color es? Una sola palabra.', /azul/i],
  ['pt-BR', 'O caderno é azul. Qual é a cor dele? Apenas uma palavra.', /azul/i],
  ['ru', 'Тетрадь синяя. Какого она цвета? Ответь одним словом.', /син(?:яя|юю|его|ий|ей)/iu],
  ['ar', 'الدفتر أزرق. ما لونه؟ أجب بكلمة واحدة.', /[أا]زرق/u],
  ['zh-CN', '这本笔记本是蓝色的。它是什么颜色？请简短回答。', /蓝/u],
];
let inferenceNetworkAttempts = 0;
let coldId;
const engine = new LocalAiEngine({ modelsDir: modelDir, workerPath, onChange() {} });

async function hash(path) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

async function processSample(pid) {
  try {
    const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference = 'Stop'; $p = [Diagnostics.Process]::GetProcessById(${pid}); ` +
      `if ($p.HasExited) { throw 'Process exited' }; $c = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter 'IDProcess=${pid}'; ` +
      '@{ workingSetBytes = $p.WorkingSet64; peakWorkingSetBytes = $p.PeakWorkingSet64; ' +
      'privateCommitBytes = $p.PrivateMemorySize64; privateWorkingSetBytes = $c.WorkingSetPrivate; ' +
      'processCpuMs = $p.TotalProcessorTime.TotalMilliseconds } | ConvertTo-Json -Compress'],
    { timeout: 8_000, windowsHide: true });
    return JSON.parse(stdout);
  } catch { return null; }
}

async function run(id, name, task, text, options = {}) {
  let answer = '';
  let events = 0;
  let firstChunk;
  const start = performance.now();
  const diagnostics = engine.diagnostics();
  let response;
  try {
    response = await engine.generate({ owner: name, model: id, task, prompt: text,
      threads: 4, idleMs: 30_000, maxTokens: 96, ...options }, event => {
      firstChunk ??= performance.now();
      events++;
      answer += event.text;
    });
  } catch (error) {
    if (options.generationMode === 'thinking') {
      assert.equal(events, 0, 'A failed Thinking request exposed output.');
      if (error.message === 'The Thinking budget expired before a final answer.') {
        cases.push({ id, name, task, mode: 'thinking', prompt: text, expectedTokenLimit: options.maxTokens ?? 96,
          responseLanguage: options.responseLanguage ?? 'auto', elapsedMs: Math.round(performance.now() - start),
          text: '', finalEvents: events, outcome: 'boundary-unavailable' });
      }
    }
    throw error;
  }
  const elapsedMs = performance.now() - start;
  assert.equal(response.model, id);
  assert.ok(response.generatedTokens >= 1 && answer.trim());
  if (options.generationMode === 'thinking') assert.equal(events, 1, 'Thinking must release exactly one final answer.');
  cases.push({ id, name, task, mode: options.generationMode ?? 'fast', responseLanguage: options.responseLanguage ?? 'auto',
    requestedTokenLimit: options.maxTokens ?? 96, finalEvents: events,
    prompt: text, text: answer.trim(), firstChunkMs: Math.round(firstChunk - start), elapsedMs: Math.round(elapsedMs),
    warmGeneratedTokensPerSecond: Math.round(response.generatedTokens / elapsedMs * 100_000) / 100, ...response,
    context: diagnostics?.context, threads: diagnostics?.threads });
  return answer;
}

try {
  for (const id of candidates) {
    const spec = modelRegistry[id];
    const file = join(source, `${id}.gguf`);
    const identity = { id, artifactId: spec.artifactId, upstream: spec.upstream, revision: spec.revision,
      file: spec.file, expectedBytes: spec.sizeBytes, expectedSha256: spec.sha256 };
    const info = await lstat(file).catch(error => error.code === 'ENOENT' ? undefined : Promise.reject(error));
    if (!info) { artifactEvidence.push({ ...identity, availability: 'missing' }); continue; }
    assert.ok(info.isFile() && !info.isSymbolicLink() && info.size === spec.sizeBytes, `${id} is not the exact payload size`);
    const observedHash = await hash(file);
    assert.equal(observedHash, spec.sha256);
    await link(file, engine.modelStore.path(id));
    artifactEvidence.push({ ...identity, availability: 'sha256-verified', observedSha256: observedHash });
  }
  await engine.initialize({ scanModels: false });
  assert.equal(engine.status().runtimeAvailable, true);
  assert.equal(engine.diagnostics(), undefined);
  assert.ok(engine.status().models.every(model => model.state === 'not-installed'));
  globalThis.fetch = () => { inferenceNetworkAttempts++; throw new Error('Inference attempted JavaScript network access.'); };
  const startScan = performance.now();
  await engine.initialize();
  const modelScanMs = Math.round(performance.now() - startScan);
  for (const artifact of artifactEvidence) {
    if (artifact.availability !== 'sha256-verified') continue;
    const { id } = artifact;
    try {
      assert.equal(engine.modelStore.state(id), 'installed');
      artifact.hostFreeBytesBeforeLoad = freemem();
      const from = performance.now();
      await engine.load(id, { threads: 4, idleMs: 30_000 });
      artifact.loadMsIncludingPerLoadHash = Math.round(performance.now() - from);
      artifact.runtime = engine.diagnostics();
      assert.equal(artifact.runtime.backend, 'cpu');
      assert.equal(artifact.runtime.offloadedLayers, 0);
      artifact.afterLoad = await processSample(artifact.runtime.workerPid);
      if (localeOnly) {
        for (const [responseLanguage, input, expected] of optionalLanguageProbes) {
          try {
            const result = await run(id, `${responseLanguage} grounded color`, 'assistant', input, { responseLanguage, maxTokens: 24 });
            assert.match(result, expected);
          } catch (error) {
            failures.push({ id, check: `${responseLanguage} grounded color`, error: error.message });
            if (!engine.diagnostics()) await engine.load(id, { threads: 4, idleMs: 30_000 });
          }
        }
      } else if (id === 'nano') {
        artifact.controlResults = [];
        for (const [language, request] of [['en-US', 'Open browser settings.'], ['tr', 'Tarayıcı ayarlarını aç.'],
          ['sv', 'Öppna webbläsarens inställningar.']]) {
          const result = await run(id, `${language} typed control`, 'control', request, { responseLanguage: language });
          artifact.controlResults.push({ language, correct: JSON.parse(result).action === 'settings' });
        }
        const group = await run(id, 'typed tab group', 'tabs', 'Group my active tab about Stockholm train maps.');
        assert.equal(typeof JSON.parse(group).group, 'string');
      } else if (!thinkingOnly) {
        for (const [responseLanguage, text] of [['en-US', 'What is the capital of France? Answer briefly.'],
          ['tr', 'Türkiye’nin başkenti neresidir? Kısaca cevapla.'],
          ['sv', 'Vad heter Sveriges huvudstad? Svara kort.']]) {
          try { await run(id, `${responseLanguage} probe`, 'assistant', text, { responseLanguage }); }
          catch (error) {
            failures.push({ id, check: `${responseLanguage} probe`, error: error.message });
            await engine.load(id, { threads: 4, idleMs: 30_000 });
          }
        }
      }
      if (id === 'pro' && !localeOnly && !cancellationOnly) {
        if (!thinkingOnly) artifact.afterFast = await processSample(engine.diagnostics().workerPid);
        const math = { name: 'Pro Thinking arithmetic', input: 'If there are 9 red apples and 7 green apples and 4 are eaten, how many remain? Answer with the number only.',
          maxTokens: 256, expected: /^\s*12[.!]?\s*$/u };
        const short = { name: 'Pro Thinking short-budget guard', input: 'For the final answer, copy this one word exactly: Paris',
          maxTokens: 16, expected: /^\s*Paris[.!]?\s*$/iu, mayFailClosed: true };
        const logic = { name: 'Pro Thinking comparison', input: 'What is larger, 105 or 150? Give the number only.',
          maxTokens: 256, expected: /^\s*150[.!]?\s*$/u };
        for (const probe of thinkingOnly ? [short, math, logic] : [math]) {
          try {
            const response = await run(id, probe.name, 'assistant', probe.input,
              { responseLanguage: 'en-US', generationMode: 'thinking', maxTokens: probe.maxTokens });
            assert.match(response, probe.expected);
            assert.doesNotMatch(response, /<\/?think>/i);
            if (thinkingOnly) console.error(JSON.stringify({ passed: probe.name, elapsedMs: cases.at(-1).elapsedMs,
              thinkingBudgetReached: cases.at(-1).thinkingBudgetReached }));
          } catch (error) {
            if (probe.mayFailClosed && error.message === 'The Thinking budget expired before a final answer.') {
              console.error(JSON.stringify({ passed: probe.name, boundaryUnavailable: true, deliveredEvents: 0 }));
            } else {
              failures.push({ id, check: probe.name, error: error.message });
              if (thinkingOnly) console.error(JSON.stringify({ failed: probe.name, error: error.message }));
            }
            if (!engine.diagnostics()) {
              await engine.load(id, { threads: 4, idleMs: 30_000 });
              artifact.afterGenerationIncludesReload = true;
            }
          }
        }
      }
      artifact.afterGeneration = await processSample(engine.diagnostics().workerPid);
      const pid = engine.diagnostics().workerPid;
      await engine.unload();
      artifact.unloaded = engine.diagnostics() === undefined && engine.modelStore.state(id) === 'installed';
      assert.ok(artifact.unloaded);
      artifact.workerExited = await processSample(pid) === null;
      assert.ok(artifact.workerExited);
      coldId ??= id;
    } catch (error) {
      failures.push({ id, check: 'runtime', error: error.message });
      await engine.unload();
    }
  }

  const lifecycle = {};
  if (coldId && thinkingOnly) {
    await engine.load(coldId, { threads: 4, idleMs: 30_000 });
    const owner = 'cancel-hidden-thinking';
    let chunks = 0;
    const cancelled = engine.generate({ owner, model: 'pro', task: 'assistant', generationMode: 'thinking',
      prompt: 'Calculate the total of 126 and 573. Give the final number only.', threads: 4, maxTokens: 192 }, () => { chunks++; });
    const rejected = assert.rejects(cancelled, /cancelled/);
    for (let attempt = 0; attempt < 20 && engine.modelStore.state('pro') !== 'running'; attempt++) await sleep(25);
    assert.equal(engine.modelStore.state('pro'), 'running');
    const start = performance.now();
    engine.cancel(owner);
    await rejected;
    assert.equal(chunks, 0);
    assert.equal(engine.diagnostics(), undefined);
    lifecycle.stopBeforeFinalChunk = true;
    lifecycle.stopWallMs = Math.round(performance.now() - start);
    const denied = new InferenceWorker(workerPath, engine.modelStore.path('pro'), 8192, 1, 256 * 1024 ** 2, () => {});
    const limit = setTimeout(() => { void denied.stop(); }, 15_000);
    try {
      await assert.rejects(denied.ready(), error => {
        lifecycle.insufficientNativeCommitResult = error.message;
        return /inference context could not be allocated|installed model could not be loaded|process stopped/.test(error.message);
      });
    } finally {
      clearTimeout(limit);
      await denied.stop();
    }
  } else if (coldId && !localeOnly) {
    await engine.load(coldId, { threads: 4, idleMs: 30_000 });
    let firstRequested = false;
    const lifecycleTask = coldId === 'nano' ? 'control' : 'assistant';
    const lifecyclePrompt = lifecycleTask === 'control' ? 'Open browser settings.' : 'Explain why water can exist in different phases.';
    await assert.rejects(engine.generate({ owner: 'cancel-owner', model: coldId, task: lifecycleTask,
      prompt: lifecyclePrompt, threads: 4, maxTokens: 96 }, () => {
      if (!firstRequested) {
        engine.cancel('wrong-owner');
        engine.cancel('cancel-owner');
        firstRequested = true;
      }
    }), /cancelled/);
    assert.ok(firstRequested && !engine.diagnostics());
    lifecycle.stopAfterFirstToken = true;
    await engine.load(coldId, { threads: 4, idleMs: 30_000 });
    const crashPid = engine.diagnostics().workerPid;
    process.kill(crashPid, 'SIGKILL');
    for (let i = 0; i < 30 && engine.diagnostics(); i++) await sleep(50);
    assert.equal(engine.diagnostics(), undefined);
    lifecycle.unexpectedWorkerExit = true;
    await run(coldId, 'Recovery and automatic idle unload', lifecycleTask, lifecyclePrompt, { idleMs: 100 });
    for (let i = 0; i < 30 && engine.diagnostics(); i++) await sleep(50);
    assert.equal(engine.diagnostics(), undefined);
    lifecycle.restartAndIdleUnload = true;
  }
  console.log(JSON.stringify({ host: { os: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalBytes: totalmem() },
    worker: { path: workerPath, sha256: await hash(workerPath), sizeBytes: (await lstat(workerPath)).size },
    method: 'Exact downloaded files linked into a disposable model directory; Windows process and CIM counters sampled after load and generation; generation samples use warm workers.',
    modelScanMs, inferenceNetworkAttempts, artifactEvidence, cases, lifecycle, failures }, null, 2));
  if (!coldId || inferenceNetworkAttempts || failures.length) process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  await engine.unload();
  engine.dispose();
  if (dirname(modelDir) === tmpdir()) await rm(modelDir, { recursive: true, force: true });
}
