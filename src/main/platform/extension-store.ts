import { maxArchive, readCrx, shaHex } from './extension-archive';
import { readExtensionManifest } from './extension-manifest';
import { webStoreListing } from './policy';

const officialUpdater = 'https://clients2.google.com/service/update2/crx';
const officialCdn = 'https://clients2.googleusercontent.com';
const validId = /^[a-p]{32}$/u;
const validDigest = /^[a-f\d]{64}$/u;
const validVersion = /^\d{1,5}(?:\.\d{1,5}){0,3}$/u;

export function listingId(input: unknown): string {
  const listing = webStoreListing(input);
  const id = listing.pathname.split('/').filter(Boolean).at(-1);
  if (!id || !validId.test(id)) throw new Error('Choose the exact Chrome Web Store listing.');
  return id;
}

export function updateRequest(id: string, engineVersion: string) {
  if (!validId.test(id) || !validVersion.test(engineVersion)) throw new Error('Invalid Chrome Web Store update request.');
  const url = new URL(officialUpdater);
  url.search = new URLSearchParams({ prodversion: engineVersion, acceptformat: 'crx3', x: `id=${id}&v=0.0.0.0&uc` }).toString();
  return url;
}

function xmlAttributes(text: string) {
  const values = new Map<string, string>();
  const patterns = /\s+([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/gyu;
  let end = 0;
  for (let match = patterns.exec(text); match; match = patterns.exec(text)) {
    end = patterns.lastIndex;
    if (values.has(match[1])) throw new Error('The Store update response repeats an attribute.');
    values.set(match[1], (match[2] ?? match[3]).replace(/&amp;/gu, '&'));
  }
  if (text.slice(end).trim()) throw new Error('The Store update response has invalid attributes.');
  return values;
}

export function parseStoreUpdate(xml: string, id: string) {
  if (!validId.test(id) || xml.length > 32768 || /<!|<\?(?!xml\s)/iu.test(xml)) {
    throw new Error('Invalid Store update response.');
  }
  const elements = [...xml.matchAll(/<app(\s[^<>]+)>\s*<updatecheck(\s[^<>]+?)\s*\/>\s*<\/app>/gu)];
  if (elements.length !== 1) throw new Error('The Store did not return one package for this listing.');
  const app = xmlAttributes(elements[0][1]);
  const update = xmlAttributes(elements[0][2]);
  if (app.get('appid') !== id || app.get('status') !== 'ok' || update.get('status') !== 'ok' || update.get('protected') !== '0') {
    throw new Error('The Store package is unavailable for this listing through public acquisition.');
  }
  const version = update.get('version');
  const digest = update.get('hash_sha256');
  const size = update.get('size');
  if (!version || !validVersion.test(version) || !digest || !validDigest.test(digest) || !size || !/^[1-9]\d{0,7}$/u.test(size) ||
    Number(size) > maxArchive) throw new Error('The Store package manifest lacks valid version, digest, or size data.');
  let cdn: URL;
  try {
    cdn = new URL(update.get('codebase') ?? '');
  } catch {
    throw new Error('The Store package URL is invalid.');
  }
  if (cdn.origin !== officialCdn || cdn.username || cdn.password || cdn.search || cdn.hash ||
    !/^\/crx\/blobs\/[\w-]+\/[\w-]+\.crx$/iu.test(cdn.pathname)) throw new Error('The Store package URL is outside the authorized HTTPS CDN.');
  return { version, digest, bytes: Number(size), cdn };
}

async function boundedFetch(url: URL, cap: number) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error(`Chrome Web Store request returned HTTP ${response.status}.`);
  const declared = response.headers.get('content-length');
  if (declared && Number(declared) > cap) {
    await response.body.cancel();
    throw new Error('The Store response exceeds its information or package limit.');
  }

  const chunks: Buffer[] = [];
  const stream = response.body.getReader();
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      bytes += value.length;
      if (bytes > cap) throw new Error('The Store response exceeds its information or package limit.');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await stream.cancel().catch(() => undefined);
    stream.releaseLock();
  }
  return Buffer.concat(chunks, bytes);
}

export async function acquireStorePackage(id: string, engineVersion: string) {
  const identity = parseStoreUpdate((await boundedFetch(updateRequest(id, engineVersion), 32768)).toString('utf8'), id);
  const archive = await boundedFetch(identity.cdn, identity.bytes);
  if (archive.length !== identity.bytes || shaHex(archive) !== identity.digest) throw new Error('The Store package differs from the published size or SHA-256.');
  const verified = readCrx(archive, id);
  const manifest = readExtensionManifest(verified.files);
  if (manifest.version !== identity.version) throw new Error('The signed manifest version differs from the Store update response.');
  return { archive, verified, manifest, cwsVersion: identity.version };
}
