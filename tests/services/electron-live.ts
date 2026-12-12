import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, BaseWindow, safeStorage, session } from 'electron';
import { AiService } from '../../src/main/services/ai.js';
import { BrowserDataStore } from '../../src/main/services/data-store.js';
import type { ServiceContext } from '../../src/main/services/downloads.js';
import { OFFICIAL_MODELS } from '../../src/main/services/model-registry.js';
import { ResearchService } from '../../src/main/services/research.js';

const root = mkdtempSync(path.join(tmpdir(), 'sapifortis-services-runtime-'));
app.setPath('userData', root);
app.enableSandbox();
void run().catch((error: unknown) => {
  console.error(error);
  app.exit(1);
});

async function run() {
  await app.whenReady();
  const data = new BrowserDataStore(root);
  const window = new BaseWindow({ show: false });
  const owner: ServiceContext = { profileId: 'fixture', privateMode: false, window, session: session.defaultSession };
  const second = new BaseWindow({ show: false });
  const otherWindow = { ...owner, window: second };
  const applied: string[] = [];
  const ai = new AiService(root, path.resolve('.cache/native'), data, () => undefined, (_owner, proposal) => {
    applied.push(proposal.action);
    return { accepted: true };
  });
  const requested: URL[] = [];
  const research = new ResearchService(data, async (url) => {
    requested.push(url);
    return { query: { pages: [{ pageid: 37, index: 1, title: 'Controlled article', extract: 'Source excerpt.' }] } };
  });
  let exitCode = 1;

  try {
    assert.equal(process.platform, 'win32');
    assert.ok(await safeStorage.isAsyncEncryptionAvailable());
    const probe = 'synthetic restart checkpoint identity';
    const envelope = await safeStorage.encryptStringAsync(probe);
    assert.ok(!envelope.includes(Buffer.from(probe)));
    assert.equal((await safeStorage.decryptStringAsync(envelope)).result, probe);
    console.log(`Electron ${process.versions.electron} Windows safeStorage verified on a synthetic value.`);

    const initialOffline = await research.handle(owner, 'search', { query: 'Synthetic source request' });
    assert.equal((initialOffline as { state?: string }).state, 'offline');
    assert.equal(requested.length, 0);
    await research.handle(owner, 'settings', { mode: 'permission' });
    assert.equal((await research.handle({ ...owner, privateMode: true }, 'search', { query: 'Private fixture' }) as { state?: string }).state,
      'offline');
    const pending = await research.handle(owner, 'search', { query: 'Synthetic source request' }) as { state: string; token: string };
    assert.equal(pending.state, 'permission-required');
    assert.equal(requested.length, 0);
    await research.handle(otherWindow, 'search', { query: 'Synthetic source request', token: pending.token });
    assert.equal(requested.length, 0);
    const result = await research.handle(owner, 'search', { query: 'Synthetic source request', token: pending.token }) as {
      state: string; sources: Array<{ id: string; status: string; url: string; excerpt?: string }>;
    };
    assert.equal(result.state, 'completed');
    assert.equal(requested.length, 1);
    assert.deepEqual(result.sources.map(({ id, status, url, excerpt }) => ({ id, status, url, excerpt })), [
      { id: 'S1', status: 'read', url: 'https://en.wikipedia.org/?curid=37', excerpt: 'Source excerpt.' },
    ]);
    await research.handle(owner, 'search', { query: 'Synthetic source request', token: pending.token });
    assert.equal(requested.length, 1);
    await research.handle(owner, 'settings', { mode: 'offline' });
    await research.handle(owner, 'search', { query: 'Synthetic source request' });
    assert.equal(requested.length, 1);
    console.log('Research: offline/private silence, window-bound one-use permission and canonical source record passed.');

    const nano = OFFICIAL_MODELS.find((model) => model.id === 'nano')!;
    const prior = await ai.handle(owner, 'models', {}) as { settings: { enabled: boolean; routing: string }; runtime: { state: string } };
    assert.equal(prior.settings.enabled, false);
    assert.equal(prior.settings.routing, 'ask');
    assert.equal(prior.runtime.state, 'idle');
    const modelFile = process.argv.find((arg) => arg.endsWith('.gguf'));
    if (process.argv.includes('--online-model')) {
      await ai.handle(owner, 'download', { id: 'nano' });
      for (const end = Date.now() + 180_000; Date.now() < end;) {
        const state = await ai.handle(owner, 'models', {}) as {
          models: Array<{ id: string; ready: boolean; status: string; reason?: string }>;
        };
        const entry = state.models.find(({ id }) => id === 'nano')!;
        if (entry.ready) break;
        if (entry.status === 'failed') throw new Error(entry.reason);
        await sleep(500);
      }
      await ai.handle(owner, 'verify', { id: 'nano' });
      console.log(`Actual Model Hub acquisition passed publisher data and local verification for ${nano.id} (${nano.bytes} bytes, ${nano.sha256}).`);
    } else {
      assert.ok(modelFile, 'Use --online-model or provide the exact Nano GGUF fixture.');
      const directory = path.join(root, 'Models', owner.profileId);
      await mkdir(directory, { recursive: true });
      await copyFile(path.resolve(modelFile), path.join(directory, `${nano.sha256}.gguf`));
    }
    await ai.handle(owner, 'settings', { enabled: true, routing: 'ask', selected: 'light' });
    const input = { prompt: 'Open Settings.', modelId: 'nano', task: 'control' };
    const switchModel = await ai.handle(owner, 'run', input) as { state: string; approvalToken: string };
    assert.equal(switchModel.state, 'approval-required');
    const pendingProposal = await ai.handle(owner, 'run', { ...input, approvalToken: switchModel.approvalToken }) as {
      state: string; approvalToken: string; proposal: { action: string };
    };
    assert.equal(pendingProposal.state, 'proposal');
    assert.equal(pendingProposal.proposal.action, 'open-settings');
    assert.deepEqual(applied, []);
    await assert.rejects(ai.handle(otherWindow, 'apply', { approvalToken: pendingProposal.approvalToken }), /another window/u);
    await ai.handle(owner, 'apply', { approvalToken: pendingProposal.approvalToken });
    await assert.rejects(ai.handle(owner, 'apply', { approvalToken: pendingProposal.approvalToken }), /expired/u);
    assert.deepEqual(applied, ['open-settings']);
    await assert.rejects(ai.handle(owner, 'run', { prompt: 'Write a poem', modelId: 'nano', task: 'assistant' }), /reserved/u);
    console.log('Actual Nano within official Electron: Ask-before-switch, typed proposal, scoped one-use approval callback and blocked generic chat passed.');
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    ai.dispose();
    research.dispose();
    data.close();
    second.destroy();
    window.destroy();
    await sleep(50);
    await rm(root, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => undefined);
    app.exit(exitCode);
  }
}
