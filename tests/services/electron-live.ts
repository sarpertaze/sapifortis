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
  const ai = new AiService(root, path.resolve('.cache/native'), data, () => undefined);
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

    const light = OFFICIAL_MODELS.find((model) => model.id === 'light')!;
    const prior = await ai.handle(owner, 'models', {}) as { settings: { enabled: boolean; routing: string }; runtime: { state: string } };
    assert.equal(prior.settings.enabled, false);
    assert.equal(prior.settings.routing, 'ask');
    assert.equal(prior.runtime.state, 'idle');
    const modelFile = process.argv.find((arg) => arg.endsWith('.gguf'));
    if (process.argv.includes('--online-model')) {
      await ai.handle(owner, 'download', { id: 'light' });
      for (const end = Date.now() + 180_000; Date.now() < end;) {
        const state = await ai.handle(owner, 'models', {}) as {
          models: Array<{ id: string; ready: boolean; status: string; reason?: string }>;
        };
        const entry = state.models.find(({ id }) => id === 'light')!;
        if (entry.ready) break;
        if (entry.status === 'failed') throw new Error(entry.reason);
        await sleep(500);
      }
      await ai.handle(owner, 'verify', { id: 'light' });
      console.log(`Actual Model Hub acquisition passed publisher data and local verification for ${light.id} (${light.bytes} bytes, ${light.sha256}).`);
    } else {
      assert.ok(modelFile, 'Use --online-model or provide the exact Light GGUF fixture.');
      const directory = path.join(root, 'Models', owner.profileId);
      await mkdir(directory, { recursive: true });
      await copyFile(path.resolve(modelFile), path.join(directory, `${light.sha256}.gguf`));
    }
    await ai.handle(owner, 'settings', { enabled: true, routing: 'ask', selected: 'medium' });
    await assert.rejects(ai.handle(owner, 'run', { modelId: 'nano', prompt: 'Hello' }), /Unknown model/);
    await assert.rejects(ai.handle(owner, 'run', { task: 'control', prompt: 'Open Settings.' }), /Bilgeulak/);
    const input = { prompt: 'Write a short poem.', modelId: 'light', task: 'assistant' };
    const pendingChat = await ai.handle(owner, 'run', input) as { state: string; approvalToken: string };
    assert.equal(pendingChat.state, 'approval-required');
    const approved = { ...input, approvalToken: pendingChat.approvalToken };
    const chat = await ai.handle(owner, 'run', approved) as {state: string; modelId: string; text: string};
    assert.equal(chat.state, 'completed');
    assert.equal(chat.modelId, 'light');
    assert.ok(chat.text.trim());
    assert.equal((await ai.handle(owner, 'run', approved) as {state: string}).state, 'approval-required');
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
