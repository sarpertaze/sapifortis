import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPreferences } from '../../src/main/preferences';

test('Full language packs are opt-in, installed offline, and checked before replacing a copy', async (context) => {
  const assets = path.resolve('assets');
  const optional = path.join(assets, 'languages', 'optional');
  const { packs } = JSON.parse(await readFile(path.join(optional, 'inventory.json'), 'utf8'));
  const directory = await mkdtemp(path.join(tmpdir(), 'sapifortis-bundled-languages-'));
  const resources = path.join(directory, 'locale-packs');
  const data = path.join(directory, 'profile');
  const catalog = { version: 'fixture', origin: 'https://127.0.0.1:9/', packs };
  const fetch = context.mock.method(globalThis, 'fetch', () => { throw new Error('The offline bundle contacted the network.'); });
  try {
    await mkdir(resources);
    const locales = Object.keys(packs);
    assert.equal(locales.length, 7);
    await Promise.all(locales.map((locale) => copyFile(path.join(optional, `${locale}.json`), path.join(resources, `${locale}.json`))));
    const store = createPreferences(data, assets, catalog, resources);
    const offered = await store.list();
    assert.equal(offered.source, 'bundled');
    assert.equal(offered.canDownload, true);
    assert.deepEqual(offered.core, ['en-US', 'sv', 'tr']);
    assert.equal(offered.optional.length, 7);
    assert.ok(offered.optional.every((entry) => !entry.installed && entry.status === 'available'));
    await assert.rejects(store.update('regular', { locale: 'de' }, false), /Install the selected display language/);

    for (const locale of locales) {
      assert.deepEqual(await store.install(locale), { locale, installed: true });
      const bytes = await readFile(path.join(data, 'Languages', `${locale}.json`));
      assert.equal(bytes.length, packs[locale].bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), packs[locale].sha256);
      assert.equal((await store.strings(locale)).locale, locale);
    }
    assert.ok((await store.list()).optional.every((entry) => entry.installed));
    assert.equal((await store.update('regular', { locale: 'de' }, false)).locale, 'de');
    const reopened = createPreferences(data, assets, catalog, resources);
    const selected = await reopened.read('regular');
    assert.equal(selected.locale, 'de');
    await assert.rejects(reopened.remove('de', selected), /different display language/);
    const english = await reopened.update('regular', { locale: 'en-US' }, false);
    assert.equal((await reopened.remove('de', english)).installed, false);
    await assert.rejects(reopened.strings('de'), /unavailable/);
    assert.equal((await reopened.install('de')).installed, true);

    const damaged = await readFile(path.join(resources, 'de.json'));
    damaged[0] ^= 1;
    await writeFile(path.join(resources, 'de.json'), damaged);
    await assert.rejects(reopened.install('de'), /failed SHA-256 verification/);
    assert.equal((await reopened.strings('de')).locale, 'de');

    await writeFile(path.join(resources, 'es.json'), Buffer.alloc(packs.es.bytes + 1));
    await assert.rejects(reopened.install('es'), /failed size verification/);
    assert.equal((await reopened.strings('es')).locale, 'es');

    await rename(path.join(resources, 'fr.json'), path.join(resources, 'fr.removed'));
    await assert.rejects(reopened.install('fr'), /bundled language package is missing/);
    assert.equal((await reopened.strings('fr')).locale, 'fr');
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
