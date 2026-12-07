import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, outputFile] = process.argv.slice(2);
assert.ok(executable && outputFile, 'Provide the unpacked Sapifortis executable and a JSON evidence path.');
const source = {
  repository: 'bartowski/SmolLM2-135M-Instruct-GGUF',
  revision: '09816acd5d99df7be770d85ea30822623dab342c',
  bytes: 105454432,
  sha256: '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d',
};
const modelId = `community-${source.sha256}`;
const browser = await launchPackagedFixture(executable);
const resources = join(dirname(browser.executable), 'resources');
const directory = join(browser.profile, 'ai', 'models');
const modelPath = join(directory, `${modelId}.gguf`);
const invoke = (action, timeout) => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`, timeout);
const read = () => browser.evaluate(`window.sapifortis.getState().then(data => ({
  version:data.version, visible:data.windowVisible, ai:data.ai, research:data.research, panel:data.panel, workspace:data.workspaceId
}))`);
const modelState = async () => (await read()).ai?.models.find(model => model.id === modelId);
const operation = (operation, id = modelId, consent) => ({ type: 'ai:model', operation, id, ...(consent ? { consent } : {}) });
const evidence = { executable: browser.executable, runtime: browser.runtime, source, modelId, checks: {} };

async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function succeed(action, timeout) {
  const result = await invoke(action, timeout);
  assert.ok(result?.ok, `${action.type}${action.operation ? '/' + action.operation : ''}: ${result?.message ?? 'failed'}`);
  return result;
}

async function consentFor(action) {
  const { modelConsent: grant } = await succeed(operation(action));
  assert.equal(grant?.id, modelId);
  assert.equal(grant.operation, action);
  assert.equal(grant.artifact.sha256, source.sha256);
  return grant.token;
}

async function click(label, within) {
  await until(() => browser.evaluate(`(() => {
    const scope = document.querySelector(${JSON.stringify(within)});
    const button = [...(scope?.querySelectorAll('button') ?? [])].find(item => item.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`), label);
}

async function approveFromHub(label) {
  await click('Community Models', 'nav[aria-label="Model Hub"]');
  await click(label, 'section[aria-labelledby="ai-models-heading"]');
  const dialog = await until(() => browser.evaluate(`(() => {
    const box = document.querySelector('dialog.model-consent-dialog[open]');
    return box && { text: box.textContent, focus: document.activeElement?.textContent?.trim() };
  })()`), `${label} consent dialog`);
  assert.ok(dialog.text.includes(source.revision) && dialog.text.includes('apache-2.0'));
  assert.equal(dialog.focus, 'Cancel');
  await click(label, 'dialog.model-consent-dialog[open]');
}

function step(label, data) {
  evidence.checks[label] = data;
  console.log(`${label} ${JSON.stringify(data)}`);
}

try {
  evidence.executableSha256 = await fingerprint(browser.executable);
  evidence.asarSha256 = await fingerprint(join(resources, 'app.asar'));
  evidence.workerSha256 = await fingerprint(join(resources, 'ai', 'sapifortis-ai.exe'));
  const base = await until(async () => {
    const state = await read();
    return state.visible ? state : undefined;
  }, 'visible state inside the owned test desktop', 20_000);
  assert.equal(base.version, '1.0.0');
  assert.equal(base.ai.enabled, false);
  assert.equal(base.research.mode, 'offline');
  await succeed({ type: 'language:select', locale: 'en-US' });
  await succeed({ type: 'ai:settings', patch: { onboarded: true } });
  await succeed({ type: 'panel', panel: 'ai-models' });
  await until(() => browser.evaluate("Boolean(document.querySelector('nav[aria-label=\"Model Hub\"]'))"), 'normal Model Hub surface');
  const catalogQuery = await succeed({ type: 'ai:catalog', query: source.repository }, 30_000);
  assert.ok(catalogQuery.catalog.models.some(item => item.repository === source.repository));
  const { community } = await succeed({ type: 'ai:community',
    url: `https://huggingface.co/${source.repository}/resolve/${source.revision}/SmolLM2-135M-Instruct-Q4_K_M.gguf` }, 30_000);
  assert.equal(community.id, modelId);
  assert.equal(community.artifact.sizeBytes, source.bytes);
  assert.equal(community.artifact.license, 'apache-2.0');
  step('liveCatalogAndImmutablePreview', true);

  const abandoned = await consentFor('install');
  assert.equal((await invoke(operation('repair', modelId, abandoned))).ok, false);
  assert.equal((await invoke(operation('install', 'nano', abandoned))).ok, false);
  await succeed(operation('decline-consent', modelId, abandoned));
  assert.equal((await invoke(operation('install', modelId, abandoned))).ok, false);
  const stale = await consentFor('install');
  await succeed({ type: 'panel', panel: 'browse' });
  await succeed({ type: 'panel', panel: 'ai-models' });
  assert.equal((await invoke(operation('install', modelId, stale))).ok, false);
  const otherProfile = await consentFor('install');
  await succeed({ type: 'workspace:create', name: 'Hub isolated consent fixture', isolated: true });
  assert.notEqual((await read()).workspace, base.workspace);
  await succeed({ type: 'panel', panel: 'ai-models' });
  assert.equal((await invoke(operation('install', modelId, otherProfile))).ok, false);
  await succeed({ type: 'workspace:select', id: base.workspace });
  await succeed({ type: 'panel', panel: 'ai-models' });
  assert.equal((await modelState()).state, 'not-installed');
  step('scopeMismatchDeclineAndPanelOrProfileRevocation', true);

  await succeed({ type: 'settings', patch: { downloadLimitKiB: 512 } });
  await approveFromHub('Download model');
  const progress = await until(async () => {
    const state = await modelState();
    if (['failed', 'corrupted', 'incompatible'].includes(state?.state)) throw new Error(state.error ?? state.state);
    return state?.state === 'downloading' && state.receivedBytes > 0 ? state : undefined;
  }, 'bounded transfer with nonzero progress', 90_000);
  await succeed(operation('cancel'));
  const paused = await until(async () => {
    const state = await modelState();
    return state?.state === 'paused' ? state : undefined;
  }, 'paused model transfer');
  assert.ok(paused.receivedBytes > 0 && paused.receivedBytes < source.bytes);
  step('pauseAndPreservedPartial', { route: progress.transferRoute, bytes: paused.receivedBytes });

  await succeed({ type: 'settings', patch: { downloadLimitKiB: 0 } });
  const installToken = await consentFor('install');
  await succeed(operation('install', modelId, installToken), 220_000);
  assert.equal((await invoke(operation('install', modelId, installToken))).ok, false);
  assert.equal((await modelState()).state, 'installed');
  assert.equal((await stat(modelPath)).size, source.bytes);
  assert.equal(await fingerprint(modelPath), source.sha256);
  await succeed(operation('verify'), 30_000);
  const { modelUpdate } = await succeed(operation('check-update'), 30_000);
  if (modelUpdate.available) {
    assert.notEqual(modelUpdate.candidate.artifact.sha256, source.sha256);
    assert.equal((await modelState()).state, 'installed');
  }
  step('installedAndVerified', { route: (await modelState()).transferRoute, currentUpdateFound: modelUpdate.available });

  const database = new DatabaseSync(join(directory, 'registry.sqlite'), { readOnly: true });
  try {
    const row = database.prepare('SELECT spec FROM artifacts WHERE id = ?').get(modelId);
    const stored = JSON.parse(row.spec);
    assert.equal(stored.revision, source.revision);
    assert.equal(stored.sha256, source.sha256);
    assert.equal(stored.chatFormat, 'chatml');
  } finally { database.close(); }
  await succeed({ type: 'ai:settings', patch: { enabled: true, preferred: modelId, maxTokens: 42, threads: 4 } });
  await succeed(operation('load'), 60_000);
  assert.equal((await read()).ai.backend, 'cpu');
  await succeed({ type: 'panel', panel: 'browse' });
  const request = { type: 'ai:run', task: 'assistant', requestId: randomUUID(),
    model: modelId, generationMode: 'fast', prompt: 'In one word, what is the capital of France?' };
  const streamed = await browser.evaluate(`(async () => {
    const request = ${JSON.stringify(request)};
    const chunks = [];
    const unsubscribe = window.sapifortis.onAiToken(event => {
      if (event.requestId === request.requestId) chunks.push(event.text);
    });
    try { return { result: await window.sapifortis.invoke(request), chunks }; }
    finally { unsubscribe(); }
  })()`, 120_000);
  assert.ok(streamed.result.ok, streamed.result.message);
  assert.equal(streamed.result.ai.model, modelId);
  assert.ok(streamed.chunks.length > 0 && streamed.chunks.join('') === streamed.result.ai.text);
  assert.match(streamed.result.ai.text, /\bParis\b/i);
  await succeed({ type: 'panel', panel: 'ai-models' });
  await succeed(operation('unload'), 30_000);
  step('realCpuInferenceAndDefault', { chunks: streamed.chunks.length, output: streamed.result.ai.text, selected: (await read()).ai.preferred });

  const handle = await open(modelPath, 'r+');
  try {
    const byte = Buffer.alloc(1);
    await handle.read(byte, 0, 1, source.bytes - 1);
    byte[0] ^= 0xff;
    await handle.write(byte, 0, 1, source.bytes - 1);
    await handle.sync();
  } finally { await handle.close(); }
  assert.equal((await invoke(operation('verify'), 30_000)).ok, false);
  assert.equal((await modelState()).state, 'corrupted');
  await approveFromHub('Repair model');
  await until(async () => {
    const state = await modelState();
    if (['failed', 'incompatible'].includes(state?.state)) throw new Error(state.error ?? state.state);
    return state?.state === 'installed';
  }, 'repair through the explicitly confirmed model card', 220_000);
  assert.equal(await fingerprint(modelPath), source.sha256);
  await succeed(operation('verify'), 30_000);
  step('detectedCorruptionAndRepairedFromSamePinnedArtifact', true);

  await approveFromHub('Remove model');
  await until(async () => (await modelState()) === undefined, 'consent-bound model removal');
  assert.equal(await modelState(), undefined);
  assert.equal((await read()).ai.preferred, 'auto');
  await assert.rejects(stat(modelPath), { code: 'ENOENT' });
  step('removedOwnedModelAndResetDefault', true);
} catch (error) {
  evidence.failure = error.message;
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  try {
    const target = resolve(outputFile);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(evidence, null, 2) + '\n');
  } finally { await browser.close(); }
}
