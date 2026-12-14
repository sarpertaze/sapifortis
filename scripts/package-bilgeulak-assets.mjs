import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const project = fileURLToPath(new URL('../', import.meta.url));
export const json = async name => JSON.parse(await readFile(path.resolve(project, name), 'utf8'));
export const registryPath = 'assets/languages/bergamot-artifacts.reference.json';
export const registry = await json(registryPath);
export const workerPin = await json('training/bilgeulak/worker.lock.json');
export const notices = ['THIRD_PARTY_NOTICES.md', 'BILGEULAK-SOURCES.md', 'Bilgeulak-sources-v1.zip'];
export const corePairs = ['en-tr', 'tr-en', 'en-sv', 'sv-en'];
export const testPairs = ['en-fr', 'fr-en', 'en-es', 'es-en'];

export function pairFiles(pairs) {
  const result = {};
  for (const pair of pairs) {
    assert.ok(registry.pairs[pair].model);
    for (const [role, spec] of Object.entries(registry.pairs[pair])) {
      assert.match(role, /^[a-z]+$/i);
      result[`${pair}/${role}.bin`] = spec;
    }
  }
  return result;
}

export const translationFiles = {
  'bergamot-translator.js': registry.runtime.glue,
  'bergamot-translator.wasm': registry.runtime.wasm,
  'LICENSE-MPL-2.0.txt': registry.license,
  ...pairFiles(corePairs),
};

export async function metadata(file) {
  const info = await lstat(file);
  assert.ok(info.isFile(), `Not a regular package input: ${file}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { bytes: info.size, sha256: hash.digest('hex') };
}

export async function verify(file, expected) {
  const found = await metadata(file);
  if (expected.bytes !== undefined) assert.equal(found.bytes, expected.bytes, file);
  assert.equal(found.sha256, expected.sha256, file);
  return found;
}

export async function inventory(folder) {
  const files = [];
  assert.ok((await lstat(folder)).isDirectory(), folder);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      for (const file of await inventory(path.join(folder, entry.name))) files.push(entry.name + '/' + file);
    } else {
      assert.ok(entry.isFile(), entry.name);
      files.push(entry.name);
    }
  }
  return files.sort();
}
