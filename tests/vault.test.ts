import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { validateTheme, Vault } from '../src/main/vault';
import { savedSlotKey } from '../src/main/keep-active';
import { themePalettes, type DownloadRecord } from '../src/shared/contracts';
import { defaultResearchPreferences } from '../src/shared/research';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'sapifortis-vault-'));
  const vault = new Vault(directory);
  t.after(async () => {
    vault.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  return { directory, vault, backup: join(directory, 'portable.json') };
}

test('vault migrates a fresh database and reloads typed settings and workspaces', async t => {
  const { directory, vault } = await fixture(t);
  const state = vault.load();
  state.settings.language = 'sv';
  state.settings.displayLocale = 'sv';
  state.notes = 'A note\nA second line';
  state.workspaces[0].tabs.push({ id: 'tab-1', url: 'https://example.test/news', title: 'Local fixture', pinned: true, group: '', parentId: null });
  state.workspaces[0].activeTabId = 'tab-1';
  vault.save(state);
  const reopened = new Vault(directory);
  try {
    assert.deepEqual(reopened.load(), state);
    const copy = reopened.load();
    copy.notes = 'Edit without saving';
    assert.equal(reopened.load().notes, 'A note\nA second line');
  } finally {
    reopened.close();
  }
});

test('legacy locale and Advanced role migrate twice without carrying AI network permission into other profiles', async t => {
  const { directory, vault, backup } = await fixture(t);
  const initial = vault.load();
  const { displayLocale: _display, siteLanguage: _site, spellcheckEnabled: _spellcheck,
    spellcheckLanguages: _dictionaries, ...olderSettings } = initial.settings;
  const connection = new DatabaseSync(join(directory, 'vault.sqlite'));
  try {
    connection.prepare('INSERT INTO vault_snapshot (kind, snapshot) VALUES (?, ?)').run('live', JSON.stringify({
      ...initial, settings: { ...olderSettings, language: 'sv' }, ai: { preferred: 'advanced' }, researchProfiles: undefined,
    }));
  } finally { connection.close(); }
  const migrated = vault.load();
  assert.equal(migrated.ai.preferred, 'medium');
  assert.equal(migrated.ai.enabled, false);
  assert.equal(migrated.settings.displayLocale, 'sv');
  assert.equal(migrated.settings.siteLanguage, 'sv');
  assert.deepEqual(migrated.researchProfiles, {});
  assert.equal(defaultResearchPreferences.provider, 'wikipedia');
  assert.equal(defaultResearchPreferences.mode, 'offline');
  migrated.workspaces[1].isolated = true;
  migrated.researchProfiles = {
    shared: { ...defaultResearchPreferences, provider: 'wikipedia', mode: 'manual' },
    'workspace-research': { ...defaultResearchPreferences, provider: 'searxng', endpoint: 'https://search.safefixture.org/search' },
    'private-disposable': { ...defaultResearchPreferences, mode: 'automatic' },
  };
  vault.save(migrated);
  const first = vault.load();
  vault.save(first);
  assert.deepEqual(vault.load(), first);
  assert.equal(first.researchProfiles.shared.mode, 'manual');
  assert.equal(first.researchProfiles.shared.provider, 'wikipedia');
  assert.equal(first.researchProfiles['workspace-research'].mode, 'offline');
  assert.equal(first.researchProfiles['workspace-research'].provider, 'searxng');
  assert.equal(first.researchProfiles['workspace-research'].endpoint, 'https://search.safefixture.org/search');
  assert.equal(first.researchProfiles['private-disposable'], undefined);
  await vault.exportBackup(backup, first, ['settings']);
  const restored = vault.restore(await vault.readBackup(backup), initial);
  assert.deepEqual(restored.researchProfiles, {});
  assert.equal(restored.settings.displayLocale, 'sv');
});

test('Wikipedia defaults for unconfigured profiles preserve saved provider selections across a reopen', async t => {
  const { directory, vault } = await fixture(t);
  const state = vault.load();
  assert.deepEqual(state.researchProfiles, {});
  state.workspaces[1].isolated = true;
  state.researchProfiles = {
    shared: { ...defaultResearchPreferences, provider: 'brave', mode: 'automatic' },
    'workspace-research': { ...defaultResearchPreferences, provider: 'freeserp', mode: 'permission' },
  };
  vault.save(state);
  const reopened = new Vault(directory);
  try {
    const profiles = reopened.load().researchProfiles;
    assert.equal(profiles.shared.provider, 'brave');
    assert.equal(profiles.shared.mode, 'automatic');
    assert.equal(profiles['workspace-research'].provider, 'freeserp');
    assert.equal(profiles['workspace-research'].mode, 'permission');
  } finally { reopened.close(); }
});

test('Incomplete stored research preferences cannot transfer Automatic permission to the new default', async t => {
  const { directory, vault } = await fixture(t);
  const state = vault.load();
  const connection = new DatabaseSync(join(directory, 'vault.sqlite'));
  try {
    const stored = connection.prepare(`INSERT INTO vault_snapshot (kind, snapshot) VALUES ('live', ?)
      ON CONFLICT(kind) DO UPDATE SET snapshot = excluded.snapshot`);
    for (const shared of [{ mode: 'automatic' }, { provider: null, mode: 'automatic' }]) {
      stored.run(JSON.stringify({ ...state, researchProfiles: { shared } }));
      const recovered = vault.load().researchProfiles.shared;
      assert.equal(recovered.provider, 'wikipedia');
      assert.equal(recovered.mode, 'offline');
    }
  } finally { connection.close(); }
});

test('download preferences migrate older vaults and preserve explicit settings and recorded routes', async t => {
  const { directory, vault, backup } = await fixture(t);
  const initial = vault.load();
  assert.equal(initial.settings.downloadEngine, 'sade');
  assert.equal(initial.settings.downloadLimitKiB, 0);

  const { downloadEngine, downloadLimitKiB, displayLocale: _display, siteLanguage: _site, ...olderSettings } = initial.settings;
  const historical: DownloadRecord = {
    id: 'existing-download', profile: 'default', filename: 'archive.bin', path: join(directory, 'archive.bin'),
    received: 5, total: 5, status: 'completed', startedAt: 10, speed: null, eta: null, canResume: false,
  };
  const connection = new DatabaseSync(join(directory, 'vault.sqlite'));
  try {
    connection.prepare('INSERT INTO vault_snapshot (kind, snapshot) VALUES (?, ?)').run('live', JSON.stringify({
      ...initial, settings: { ...olderSettings, language: 'sv' }, downloads: [historical],
    }));
    const migrated = vault.load();
    assert.equal(migrated.settings.downloadEngine, downloadEngine);
    assert.equal(migrated.settings.downloadLimitKiB, downloadLimitKiB);
    assert.equal(migrated.settings.language, 'sv');
    assert.deepEqual(migrated.downloads, [historical]);

    connection.prepare('UPDATE vault_snapshot SET snapshot = ? WHERE kind = ?').run(JSON.stringify({
      ...initial, settings: { ...olderSettings, downloadEngine: 'unknown-engine', downloadLimitKiB: 4 }, downloads: [historical],
    }), 'live');
    assert.equal(vault.load().settings.downloadEngine, 'sade');
    assert.equal(vault.load().settings.downloadLimitKiB, 0);
    migrated.settings.downloadEngine = 'legacy';
    migrated.settings.downloadLimitKiB = 2048;
    migrated.downloads.push({ ...historical, id: 'fallback-download', engine: 'sade', route: 'chromium-fallback', limitKiB: 1024 });
    vault.save(migrated);
    const reopened = new Vault(directory);
    try { assert.deepEqual(reopened.load(), migrated); }
    finally { reopened.close(); }

    await vault.exportBackup(backup, migrated, ['settings']);
    const restored = vault.restore(await vault.readBackup(backup), initial);
    assert.equal(restored.settings.downloadEngine, 'legacy');
    assert.equal(restored.settings.downloadLimitKiB, 2048);
    assert.deepEqual(restored.downloads, []);
  } finally { connection.close(); }
});

test('portable backup excludes sensitive sections and restores validated parts with a previous snapshot', async t => {
  const { vault, backup } = await fixture(t);
  const original = vault.load();
  original.settings.language = 'tr';
  original.settings.displayLocale = 'tr';
  original.settings.httpExceptions = ['http://local-device.test:8080'];
  original.notes = 'Local-only text';
  original.permissions.push({ profile: 'default', origin: 'https://example.test', permission: 'media', decision: 'allow' });
  original.history.push({ id: '1', profile: 'default', url: 'https://example.test/story?query=example#fragment', title: 'Story', visitedAt: 8 });
  const managedPath = `${'a'.repeat(64)}/${'b'.repeat(64)}`;
  original.extensions.push({ key: 'extension-key', profile: 'default', path: managedPath, name: 'Fixture',
    version: '1', manifestVersion: 3, permissions: ['storage'], enabled: true, error: null });
  vault.save(original);
  await vault.exportBackup(backup, vault.load(), ['settings', 'history', 'home', 'extensions']);
  const text = await readFile(backup, 'utf8');
  for (const excluded of ['Local-only text', managedPath, 'extension-key', '?query=', '#fragment', 'permissions":"media', 'local-device.test']) {
    assert.equal(text.includes(excluded), false, excluded);
  }
  const candidate = await vault.readBackup(backup);
  assert.deepEqual(candidate.summary.sections, ['settings', 'history', 'home', 'extensions']);
  assert.equal(candidate.summary.extensionCount, 1);

  const current = { ...original, settings: { ...original.settings, language: 'sv' as const, displayLocale: 'sv' as const },
    extensions: [], notes: 'Keep current notes' };
  vault.save(current);
  const restored = vault.restore(candidate, current);
  assert.equal(restored.settings.language, 'tr');
  assert.deepEqual(restored.settings.httpExceptions, original.settings.httpExceptions);
  assert.equal(restored.notes, 'Keep current notes');
  assert.equal(restored.history[0].url, 'https://example.test/story');
  assert.deepEqual(restored.permissions, original.permissions);
  assert.equal(restored.extensions[0].path, '');
  assert.equal(restored.extensions[0].enabled, false);
  assert.deepEqual(vault.loadRecovery(), current);
  assert.deepEqual(vault.load(), restored);
  assert.throws(() => vault.restore(candidate, restored), /verify a backup/u);
});

test('workspace backups preserve regular keep-active order and legacy backups restore defaults', async t => {
  const { vault, backup, directory } = await fixture(t);
  const regular = vault.load();
  const workspace = regular.workspaces[0];
  workspace.tabs = ['first', 'second'].map((id) => ({
    id, url: `https://example.test/${id}`, title: id, pinned: false, group: '', parentId: null,
  }));
  workspace.activeTabId = 'first';
  regular.keepActiveTabs = ['second', 'first'].map((id) => savedSlotKey(workspace.id, id));
  regular.settings.heavyKeepActive = 3;
  regular.settings.ultraHeavyKeepActive = 4;
  vault.save(regular);
  await vault.exportBackup(backup, vault.load(), ['settings', 'workspaces']);

  const restored = vault.restore(await vault.readBackup(backup), { ...regular, keepActiveTabs: [] });
  assert.deepEqual(restored.keepActiveTabs, regular.keepActiveTabs);
  assert.equal(restored.settings.heavyKeepActive, 3);
  assert.equal(restored.settings.ultraHeavyKeepActive, 4);
  const { heavyKeepActive, ultraHeavyKeepActive, ...legacySettings } = regular.settings;
  const legacy = { version: 1, createdAt: new Date().toISOString(), sections: ['settings', 'workspaces'], payload: {
    settings: legacySettings, workspaces: { workspaceId: regular.workspaceId, workspaces: regular.workspaces },
  } };
  const previousBackup = join(directory, 'previous-version.json');
  await writeFile(previousBackup, JSON.stringify({ format: 'sapifortis-backup', ...legacy,
    sha256: createHash('sha256').update(JSON.stringify(legacy)).digest('hex') }));
  const fromLegacy = vault.restore(await vault.readBackup(previousBackup), restored);
  assert.deepEqual(fromLegacy.keepActiveTabs, []);
  assert.equal(fromLegacy.settings.heavyKeepActive, 0);
  assert.equal(fromLegacy.settings.ultraHeavyKeepActive, 2);
  assert.deepEqual(vault.loadRecovery()?.keepActiveTabs, regular.keepActiveTabs);
});

test('history clearing removes the same profile from the previous restore snapshot', async t => {
  const { vault, backup } = await fixture(t);
  const state = vault.load();
  state.history.push(
    { id: '1', profile: 'default', url: 'https://example.test/', title: 'Story', visitedAt: 8 },
    { id: '2', profile: 'work', url: 'https://example.test/', title: 'Other profile', visitedAt: 8 },
  );
  await vault.exportBackup(backup, state, ['settings']);
  const restored = vault.restore(await vault.readBackup(backup), state);
  const result = vault.clearHistory(restored, 'default');
  assert.deepEqual(result.history.map(item => item.profile), ['work']);
  assert.deepEqual(vault.load(), result);
  assert.deepEqual(vault.loadRecovery()?.history.map(item => item.profile), ['work']);
});

test('failed second restore write leaves both SQLite snapshots untouched', async t => {
  const { vault, backup, directory } = await fixture(t);
  const earlier = vault.load();
  await vault.exportBackup(backup, earlier, ['settings']);
  const current = { ...earlier, notes: 'Retain', settings: { ...earlier.settings, language: 'sv' as const, displayLocale: 'sv' as const } };
  vault.save(current);
  const candidate = await vault.readBackup(backup);

  const connection = new DatabaseSync(join(directory, 'vault.sqlite'));
  try {
    connection.exec(`CREATE TRIGGER guard_live_update BEFORE UPDATE ON vault_snapshot
      WHEN NEW.kind = 'live' BEGIN SELECT RAISE(ABORT, 'simulated live write failure'); END;`);
    assert.throws(() => vault.restore(candidate, current), /simulated live write failure/u);
    assert.deepEqual(vault.load(), current);
    assert.equal(vault.loadRecovery(), null);
    connection.exec('DROP TRIGGER guard_live_update');
    assert.equal(vault.restore(candidate, current).settings.language, 'en');
    assert.deepEqual(vault.loadRecovery(), current);
  } finally {
    connection.close();
  }
});

test('vault rejects corrupted, version-mismatched, and duplicate-section backups', async t => {
  const { vault, backup } = await fixture(t);
  const state = vault.load();
  vault.save(state);
  await vault.exportBackup(backup, state, ['settings', 'history']);
  const contents = await readFile(backup, 'utf8');
  for (const [invalid, problem] of [
    ['{', /JSON/u],
    [contents.replace('"language":"en"', '"language":"sv"'), /checksum/u],
    [contents.replace('"version":1', '"version":42'), /backup format/u],
    [contents.replace('"sections":["settings","history"]', '"sections":["settings","settings"]'), /Duplicate backup section/u],
  ] as const) {
    await writeFile(backup, invalid);
    await assert.rejects(vault.readBackup(backup), problem);
    assert.deepEqual(vault.load(), state);
  }
});

test('vault refuses private profile rows and backup fields that could install an extension', async t => {
  const { directory, vault, backup } = await fixture(t);
  const state = vault.load();
  state.history.push({ id: '1', profile: 'private-1', url: 'https://example.test/', title: 'Private', visitedAt: 8 });
  assert.throws(() => vault.save(state), /Private profiles/u);
  const body = { version: 1, createdAt: new Date().toISOString(), sections: ['extensions'], payload: { extensions: [
    { profile: 'default', name: 'Fixture', version: '1', manifestVersion: 3, permissions: [], path: join(directory, 'unpacked') },
  ] } };
  await writeFile(backup, JSON.stringify({ format: 'sapifortis-backup', ...body,
    sha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }));
  await assert.rejects(vault.readBackup(backup), /Unexpected fields in extension metadata/u);
  assert.equal(vault.load().extensions.length, 0);
});

test('custom theme validator accepts accessible colors and rejects unreadable or non-HEX imports', () => {
  const theme = { id: 'custom:fixture', name: 'Fixture Theme', radius: 10, colors: themePalettes.midnight };
  assert.deepEqual(validateTheme(theme), theme);
  assert.throws(() => validateTheme({ ...theme, colors: { ...theme.colors, text: theme.colors.surface } }), /text contrast/u);
  assert.throws(() => validateTheme({ ...theme, colors: { ...theme.colors, text: 'navy' } }), /HEX/u);
});
