import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';

export const corePairs = ['en-tr', 'tr-en', 'en-sv', 'sv-en'];
const manifest = JSON.parse(await readFile(new URL('../src/main/bergamot-artifacts.json', import.meta.url), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const matches = (bytes, asset) => bytes.length === asset.bytes && digest(bytes) === asset.sha256;
const entries = [
  ...Object.entries(manifest.runtime),
  ...corePairs.flatMap(pair => Object.entries(manifest.pairs[pair]).map(([file, asset]) => [`${pair}/${file}`, asset])),
];

export async function stageTranslationCore(root) {
  async function stage([name, asset]) {
    const destination = path.join(root, name);
    const previous = await readFile(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (previous && matches(previous, asset)) return;
    const url = new URL(asset.url);
    assert.ok(url.protocol === 'https:' && ['storage.googleapis.com', 'raw.githubusercontent.com'].includes(url.host));
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(90_000) });
    assert.equal(response.status, 200, name);
    const packed = Buffer.from(await response.arrayBuffer());
    assert.equal(packed.length, asset.packedBytes, name);
    assert.equal(digest(packed), asset.packedSha256, name);
    const options = { maxOutputLength: asset.bytes };
    const data = asset.encoding === 'gzip' ? gunzipSync(packed, options) :
      asset.encoding === 'zstd' ? zstdDecompressSync(packed, options) : packed;
    assert.ok(matches(data, asset), name);
    await mkdir(path.dirname(destination), { recursive: true });
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, data, { flag: 'wx' });
      await rename(temporary, destination);
    } finally { await rm(temporary, { force: true }); }
  }
  for (let index = 0; index < entries.length; index += 4) {
    await Promise.all(entries.slice(index, index + 4).map(stage));
  }
}

export async function verifyTranslationCore(root) {
  for (const [name, asset] of entries) {
    assert.ok(matches(await readFile(path.join(root, name)), asset), `Packaged translation asset ${name}`);
  }
}
