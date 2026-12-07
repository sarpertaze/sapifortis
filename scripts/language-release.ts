import assert from 'node:assert/strict';
import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import inventory from '../assets/languages/inventory.json';
import product from '../package.json';
import { readBoundedFile } from '../src/main/asset-transfer';
import { languageManifestBytes, signedPack, type LanguagePackManifest } from '../src/main/language-store';
import { localeResourceSchema, optionalDisplayLocales } from '../src/shared/language-packs';

const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const maxPayloadBytes = 256 * 1024;
const maxPackBytes = Math.ceil(maxPayloadBytes / 3) * 4 + 1_024;
const sourceDir = fileURLToPath(new URL('../assets/languages/', import.meta.url));

async function readPublicKey(file: string): Promise<KeyObject> {
  const pem = (await readBoundedFile(resolve(file), 1_024)).toString('utf8');
  assert.match(pem, /^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/u,
    'Expected only an SPKI public key in PEM format');
  const key = createPublicKey(pem);
  assert.equal(key.asymmetricKeyType, 'ed25519', 'The distributor key must be Ed25519');
  return key;
}

async function authoredPacks() {
  assert.equal(inventory.productVersion, product.version);
  assert.equal(inventory.schema, localeResourceSchema);
  assert(Number.isSafeInteger(inventory.revision) && inventory.revision >= 1 && inventory.revision <= 1_000_000_000);
  assert.deepEqual(Object.keys(inventory.packs).sort(), [...optionalDisplayLocales].sort());
  return Promise.all(optionalDisplayLocales.map(async locale => {
    const payload = await readBoundedFile(join(sourceDir, `${locale}.json`), maxPayloadBytes);
    const identity = { bytes: payload.length, sha256: sha256(payload) };
    assert.deepEqual(identity, inventory.packs[locale], `Authored dictionary ${locale} differs from its inventory`);
    const manifest: LanguagePackManifest = {
      schema: localeResourceSchema, productVersion: product.version, locale, revision: inventory.revision, ...identity,
    };
    return { manifest, payload };
  }));
}

const [command, targetDirectory, publicKeyFile, signatureDirectory, ...extra] = process.argv.slice(2);
if (!targetDirectory || extra.length ||
    !(command === 'prepare' && !publicKeyFile && !signatureDirectory ||
      command === 'assemble' && publicKeyFile && signatureDirectory || command === 'verify' && publicKeyFile && !signatureDirectory)) {
  throw new Error('Use prepare <new directory>, assemble <new directory> <public.pem> <signatures directory>, or verify <pack directory> <public.pem>.');
}
const target = resolve(targetDirectory);
const authored = await authoredPacks();
if (command === 'prepare') {
  await mkdir(target);
  for (const { manifest } of authored) {
    await writeFile(join(target, `${manifest.locale}.manifest`), languageManifestBytes(manifest), { flag: 'wx' });
  }
  console.log(`Prepared ${authored.length} canonical records for signing.`);
} else {
  const key = await readPublicKey(publicKeyFile);
  const distributorSpkiSha256 = sha256(key.export({ type: 'spki', format: 'der' }));
  const verified = await Promise.all(authored.map(async ({ manifest, payload }) => {
    const file = `${manifest.locale}.sapilang`;
    let pack: Buffer;
    if (command === 'verify') {
      pack = await readBoundedFile(join(target, file), maxPackBytes);
    } else {
      const signature = await readBoundedFile(join(resolve(signatureDirectory), `${manifest.locale}.sig`), 64);
      assert.equal(signature.length, 64, `Invalid raw signature length for ${manifest.locale}`);
      pack = Buffer.from(JSON.stringify({ manifest, payload: payload.toString('base64'), signature: signature.toString('base64') }));
    }
    assert.deepEqual(signedPack(pack, key).manifest, manifest, `Unexpected signed identity for ${manifest.locale}`);
    return { pack, record: { file, locale: manifest.locale, revision: manifest.revision, bytes: pack.length, sha256: sha256(pack) } };
  }));
  const distribution = { productVersion: product.version, schema: inventory.schema, distributorSpkiSha256,
    packs: verified.map(item => item.record) };
  if (command === 'assemble') {
    await mkdir(target);
    for (const { pack, record } of verified) await writeFile(join(target, record.file), pack, { flag: 'wx' });
    await writeFile(join(target, 'language-release.json'), JSON.stringify(distribution, null, 2) + '\n', { flag: 'wx' });
  } else {
    const index = await readBoundedFile(join(target, 'language-release.json'), 32 * 1024);
    assert.deepEqual(JSON.parse(index.toString('utf8')), distribution, 'Release index and signed packs differ');
  }
  console.log(`Verified ${verified.length} signed ${product.version} packs with public pin SHA-256 ${distributorSpkiSha256}.`);
}
