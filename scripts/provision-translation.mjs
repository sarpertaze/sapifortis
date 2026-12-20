import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const input = JSON.parse(await readFile(path.join(root, 'assets', 'languages', 'bergamot-artifacts.reference.json'), 'utf8'));
const directory = path.join(root, '.cache', 'translation');
const core = ['en-tr', 'tr-en', 'en-sv', 'sv-en'];
const optional = ['de-en', 'en-de', 'en-fr', 'fr-en', 'en-es', 'es-en'];
const requested = [...core, ...process.argv.slice(2).filter(pair => optional.includes(pair))];

async function publisherBytes(url, maximum) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(90_000) });
  // Both GitHub interfaces address the same immutable publisher commit; the lock still verifies the decoded bytes.
  if (response.status === 429 && url.hostname === 'raw.githubusercontent.com') {
    const [, owner, repo, revision, ...segments] = url.pathname.split('/');
    const api = new URL(`https://api.github.com/repos/${owner}/${repo}/contents/${segments.join('/')}`);
    api.searchParams.set('ref', revision);
    const metadata = await fetch(api, { redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'Sapifortis-build' } });
    if (!metadata.ok) throw new Error(`Mozilla source returned ${metadata.status}: ${url.pathname}`);
    const data = await metadata.json();
    if (data.encoding !== 'base64' || typeof data.content !== 'string' || data.size > maximum || data.content.length > maximum * 2) {
      throw new Error(`Invalid Mozilla source metadata: ${url.pathname}`);
    }
    return Buffer.from(data.content, 'base64');
  }
  if (!response.ok || !response.body) throw new Error(`Mozilla artifact returned ${response.status}: ${url.pathname}`);
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > maximum) throw new Error(`Mozilla artifact exceeded pinned size: ${url.pathname}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

function verify(buffer, size, digest, label) {
  if (buffer.length !== size || createHash('sha256').update(buffer).digest('hex') !== digest) {
    throw new Error(`Mozilla artifact differs from the pinned byte identity: ${label}`);
  }
}

async function artifact(file, descriptor) {
  try {
    const saved = await readFile(file);
    verify(saved, descriptor.bytes, descriptor.sha256, file);
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const url = new URL(descriptor.url);
  const mozillaAttachment = url.hostname === 'firefox-settings-attachments.cdn.mozilla.net' && url.pathname.startsWith('/main-workspace/translations-models/');
  if (url.protocol !== 'https:' || !(['storage.googleapis.com', 'raw.githubusercontent.com'].includes(url.hostname) || mozillaAttachment)) {
    throw new Error(`Unexpected publisher origin: ${url.origin}`);
  }
  const packed = await publisherBytes(url, descriptor.packedBytes);
  verify(packed, descriptor.packedBytes, descriptor.packedSha256, url.pathname);
  const bounds = { maxOutputLength: descriptor.bytes };
  const bytes = descriptor.encoding === 'gzip' ? gunzipSync(packed, bounds)
    : descriptor.encoding === 'zstd' ? zstdDecompressSync(packed, bounds) : packed;
  verify(bytes, descriptor.bytes, descriptor.sha256, file);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

await mkdir(directory, { recursive: true });
const license = await publisherBytes(new URL(input.license.url), 64 * 1024);
if (createHash('sha256').update(license).digest('hex') !== input.license.sha256) throw new Error('Mozilla license SHA-256 mismatch');
await writeFile(path.join(directory, 'LICENSE-MPL-2.0.txt'), license);

const runtimes = {
  'bergamot-translator.js': input.runtime.glue,
  'bergamot-translator.wasm': input.runtime.wasm,
};
await Promise.all(Object.entries(runtimes).map(([file, descriptor]) => artifact(path.join(directory, file), descriptor)));
const jobs = [];
for (const pair of new Set(requested)) {
  for (const [role, spec] of Object.entries(input.pairs[pair])) {
    jobs.push(artifact(path.join(directory, pair, `${role}.bin`), spec));
  }
}
await Promise.all(jobs);
console.log(`Verified Bergamot ${input.runtimeVersion} and pairs ${[...new Set(requested)].join(', ')}`);
