import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { LanguageStore, languageManifestBytes } from '../src/main/language-store';
import { optionalDisplayLocales, type OptionalDisplayLocale } from '../src/shared/language-packs';

async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'sapifortis-language-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('core snapshot works without storage, trust, network, or optional files', async t => {
  const root = await directory(t);
  const languages = new LanguageStore(join(root, 'absent'), undefined);
  const snapshot = await languages.snapshot('en-US');
  assert.deepEqual(snapshot.packs.filter(pack => pack.verified).map(pack => pack.id), ['en-US', 'tr', 'sv']);
  assert.equal(snapshot.trustAvailable, false);
  assert.equal(snapshot.strings, undefined);
  await assert.rejects(languages.installFile('unread-signed-file.sapilang'), /No trusted language pack distributor/);
});

test('all seven authored dictionaries verify in Full and tampered payload stays inactive', async t => {
  const root = await directory(t);
  const languages = new LanguageStore(join(root, 'managed'), resolve('assets/languages'));
  await languages.initialize();
  for (const locale of optionalDisplayLocales) {
    await languages.verify(locale);
    const state = languages.cachedSnapshot(locale);
    assert.ok(state.packs.find(pack => pack.id === locale && pack.source === 'bundled' && pack.verified));
    assert.ok(state.strings && Object.keys(state.strings).length >= 50 && state.strings.Settings !== 'Settings');
  }
  await copyFile(resolve('assets/languages', 'ar.json'), join(root, 'ar.json'));
  const original = await readFile(join(root, 'ar.json'));
  await writeFile(join(root, 'ar.json'), Buffer.concat([original, Buffer.from(' ')]));
  const tampered = new LanguageStore(join(root, 'none'), root);
  await assert.rejects(tampered.verify('ar'), /failed verification/);
  assert.equal((await tampered.snapshot('ar')).strings, undefined);
});

test('signature, independent install/remove, failed update, rollback and re-open for all seven packs', async t => {
  const root = await directory(t);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const storePath = join(root, 'managed');
  const source = join(root, 'synthetic.sapilang');
  const makePack = (locale: OptionalDisplayLocale, revision: number, corrupt = false) => {
    const payload = Buffer.from(JSON.stringify({ schema: 1, locale, strings: { Settings: `Fixture language ${locale}/${revision}` } }));
    const manifest = { schema: 1, productVersion: '1.0.0', locale, revision, bytes: payload.length,
      sha256: createHash('sha256').update(payload).digest('hex') };
    const signature = sign(null, languageManifestBytes(manifest), privateKey);
    if (corrupt) signature[0] ^= 1;
    return JSON.stringify({ manifest, payload: payload.toString('base64'), signature: signature.toString('base64') });
  };
  const first = new LanguageStore(storePath, undefined, publicKey);
  for (const locale of optionalDisplayLocales) {
    await writeFile(source, makePack(locale, 1));
    assert.equal(await first.installFile(source), locale);
    await writeFile(source, makePack(locale, 2, true));
    await assert.rejects(first.installFile(source), /signature is invalid/);
    assert.equal(first.dictionary(locale)?.Settings, `Fixture language ${locale}/1`);
    await writeFile(source, makePack(locale, 2));
    await first.installFile(source);
    await first.verify(locale);
  }
  const reopened = new LanguageStore(storePath, undefined, publicKey);
  const recovered = await reopened.snapshot();
  assert.equal(recovered.packs.filter(pack => pack.source === 'managed' && pack.revision === 2).length, 7);
  for (const locale of optionalDisplayLocales) {
    await reopened.remove(locale);
    assert.equal(reopened.cachedSnapshot(locale).strings, undefined);
    await writeFile(source, makePack(locale, 1));
    await assert.rejects(reopened.installFile(source), /roll back/);
  }
});
