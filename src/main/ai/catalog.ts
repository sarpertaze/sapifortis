import type { ModelCatalogPage } from '../../shared/model-hub';
import { AssetError, fetchApprovedAsset, type AssetFetch } from '../asset-transfer';
import { maxModelBytes } from './gguf';
import { publisherArtifact } from './registry';

const catalogHost = 'huggingface.co';
const approved = new Set([catalogHost]);
const validRepositoryPart = /^[a-z0-9][a-z0-9_.-]{0,95}$/i;
const validFilename = /^[a-z0-9][a-z0-9_. -]{0,170}\.gguf$/i;
const immutableRevision = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const supportedQuantization = /(?:[._ -])(Q2_K|Q3_K_M|Q4_K_M|Q5_K_M|Q6_K|Q8_0|BF16|F16)\.gguf$/i;
const maxResponseBytes = 2 * 1024 * 1024;
const cache = new Map<string, { expires: number; page: ModelCatalogPage }>();
const cacheTtl = 5 * 60_000;

type Json = Record<string, unknown>;

function object(value: unknown): Json | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
}

function boundedString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max && !/[\p{Cc}\p{Cf}]/u.test(value) ? value : undefined;
}

function boundedNumber(value: unknown, max = Number.MAX_SAFE_INTEGER): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : undefined;
}

function repository(value: unknown): string | undefined {
  const key = boundedString(value, 193);
  if (!key) return undefined;
  const parts = key.split('/');
  return parts.length === 2 && parts.every(part => validRepositoryPart.test(part) && !part.endsWith('.')) ? key : undefined;
}

function licenseLabel(value: unknown): string | undefined {
  return boundedString(value, 50)?.match(/^[a-z0-9][a-z0-9.-]*$/i)?.[0];
}

function cursorValue(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9+/_=%-]{1,512}$/i.test(value) ? value : undefined;
}

async function requestJson(url: URL, fetcher: AssetFetch, cancellation?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  const response = await fetchApprovedAsset(url, approved, { headers: { Accept: 'application/json' }, signal }, fetcher);
  if (response.status === 429) {
    await response.body?.cancel();
    throw new AssetError('Hugging Face is rate limiting catalog requests. Try again later.');
  }
  if (!response.ok || !response.body || !(response.headers.get('content-type') ?? '').startsWith('application/json')) {
    await response.body?.cancel();
    throw new AssetError(`Hugging Face could not return public catalog metadata (HTTP ${response.status}).`);
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      signal.throwIfAborted();
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.length;
      if (bytes > maxResponseBytes) throw new AssetError('The catalog response exceeds the supported size.');
      chunks.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const link = response.headers.get('link')?.split(',').find(field => /;\s*rel="next"/.test(field));
  const next = link?.match(/<([^>]+)>/)?.[1];
  let nextCursor: string | undefined;
  if (next) {
    const location = new URL(next, url);
    if (location.origin === url.origin && location.pathname === url.pathname) nextCursor = cursorValue(location.searchParams.get('cursor'));
  }
  return { value, nextCursor };
}

export async function searchModelCatalog(
  query: string, cursor?: string, signal?: AbortSignal, fetcher: AssetFetch = fetch,
): Promise<ModelCatalogPage> {
  const search = boundedString(query.trim(), 100);
  if (search === undefined || (cursor !== undefined && !cursorValue(cursor))) throw new AssetError('Invalid model catalog query.');
  const key = JSON.stringify([search, cursor]);
  signal?.throwIfAborted();
  const existing = cache.get(key);
  if (existing && existing.expires > Date.now()) return existing.page;
  const url = new URL('https://huggingface.co/api/models');
  url.search = new URLSearchParams({ filter: 'gguf', sort: 'downloads', direction: '-1', limit: '20' }).toString();
  if (search) url.searchParams.set('search', search);
  if (cursor) url.searchParams.set('cursor', cursor);
  const result = await requestJson(url, fetcher, signal);
  if (!Array.isArray(result.value)) throw new AssetError('The catalog response format is unavailable.');
  const page = { models: result.value.slice(0, 20).flatMap(value => {
    const entry = object(value);
    const id = repository(entry?.id);
    if (!entry || !id || entry.private === true) return [];
    const tags = Array.isArray(entry.tags) ? entry.tags.slice(0, 50) : [];
    const license = tags.find(tag => typeof tag === 'string' && tag.startsWith('license:')) as string | undefined;
    return [{
      repository: id, url: `https://huggingface.co/${id}`, license: licenseLabel(license?.slice(8)),
      updatedAt: boundedString(entry.lastModified, 40) ?? boundedString(entry.createdAt, 40),
      downloads: boundedNumber(entry.downloads), likes: boundedNumber(entry.likes),
    }];
  }), nextCursor: result.nextCursor };
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(key, { page, expires: Date.now() + cacheTtl });
  return page;
}

function checkedModelUrl(input: string): { id: string; revision?: string; file?: string } {
  if (!boundedString(input, 420)) throw new AssetError('Enter a public Hugging Face model or GGUF file URL.');
  const url = new URL(input);
  if (url.origin !== 'https://huggingface.co' || url.username || url.password || url.hash) {
    throw new AssetError('Enter a public HTTPS URL on Hugging Face.');
  }
  const segments = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  const id = repository(segments.slice(0, 2).join('/'));
  if (!id) throw new AssetError('The Hugging Face repository name is invalid.');
  if (segments.length === 2) return { id };
  const [, , route, revision, file] = segments;
  if (segments.length !== 5 || !['blob', 'resolve'].includes(route) ||
      (!immutableRevision.test(revision) && revision !== 'main') || !validFilename.test(file)) {
    throw new AssetError('Choose a single root GGUF file from a public repository.');
  }
  return { id, revision, file };
}

export async function inspectCommunityRepository(input: string, fetcher: AssetFetch = fetch, signal?: AbortSignal) {
  const selection = checkedModelUrl(input);
  const url = new URL(`https://huggingface.co/api/models/${selection.id}`);
  if (selection.revision) url.pathname += `/revision/${selection.revision}`;
  url.searchParams.set('blobs', 'true');
  const { value } = await requestJson(url, fetcher, signal);
  const metadata = object(value);
  if (!metadata || metadata.private !== false || metadata.gated !== false) {
    throw new AssetError('This repository requires additional access or distributor consent.');
  }
  const returnedId = repository(metadata.id);
  const revision = boundedString(metadata.sha, 40);
  if (returnedId?.toLowerCase() !== selection.id.toLowerCase() || !revision || !immutableRevision.test(revision) ||
      (selection.revision && selection.revision !== 'main' && selection.revision !== revision)) {
    throw new AssetError('The distributor could not resolve the requested repository to an immutable revision.');
  }
  const license = licenseLabel(object(metadata.cardData)?.license);
  if (!license) throw new AssetError('The repository has no recognized license label. Use a lawfully obtained local file.');
  const siblings = Array.isArray(metadata.siblings) ? metadata.siblings : [];
  const candidates = siblings.slice(0, 500).flatMap(entry => {
    const fileInfo = object(entry);
    const name = boundedString(fileInfo?.rfilename, 176);
    const lfs = object(fileInfo?.lfs);
    const sha256 = boundedString(lfs?.sha256, 64);
    const size = boundedNumber(lfs?.size, maxModelBytes);
    const quantization = name?.match(supportedQuantization)?.[1]?.toUpperCase();
    if (!name || !validFilename.test(name) || /(?:mmproj|[-.]\d{5}-of-\d{5})/i.test(name) ||
        !sha256 || !digestPattern.test(sha256) || !size || fileInfo?.size !== size || !quantization) return [];
    return [{ name, size, sha256, quantization }];
  });
  const file = selection.file ? candidates.find(entry => entry.name === selection.file)
    : candidates.find(entry => entry.quantization === 'Q4_K_M') ?? candidates[0];
  if (!file) throw new AssetError('No supported single-file quantization with a publisher SHA-256 was found.');
  const base = object(metadata.cardData)?.base_model;
  const upstream = repository(Array.isArray(base) ? base[0] : base);
  const termsUrl = license === 'gemma' ? 'https://gemma.ai/resources/terms/'
    : license === 'apache-2.0' ? 'https://www.apache.org/licenses/LICENSE-2.0'
      : `https://huggingface.co/${returnedId}/tree/${revision}`;
  return publisherArtifact({
    origin: 'community', title: file.name, upstream, repository: returnedId, revision, file: file.name,
    sizeBytes: file.size, sha256: file.sha256, license, termsUrl, quantization: file.quantization,
    defaultContext: 2048,
  });
}
