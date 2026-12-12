import { lookup } from 'node:dns/promises';
import { Agent, request as httpsRequest } from 'node:https';
import { connect as connectHttp2, type ClientHttp2Session } from 'node:http2';
import { BlockList, isIP } from 'node:net';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import type { Readable } from 'node:stream';

const nonPublic = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) nonPublic.addSubnet(address, prefix, 'ipv4');
const globalUnicast = new BlockList();
globalUnicast.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [
  ['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) nonPublic.addSubnet(address, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !nonPublic.check(address, 'ipv4');
  return family === 6 && !address.includes('%') &&
    globalUnicast.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6');
}

export function httpUrl(input: unknown): URL {
  if (typeof input !== 'string' || input.length > 4096 || /[\u0000-\u0020\u007f]/u.test(input)) {
    throw new Error('Invalid web address.');
  }
  const url = new URL(input);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('This action requires a web address without embedded credentials.');
  }
  return url;
}

export function publicHttpsUrl(input: unknown): URL {
  const url = httpUrl(input);
  if (url.protocol !== 'https:' || url.port || isIP(url.hostname) || url.hostname.startsWith('[') ||
      !url.hostname.includes('.') || url.hostname.endsWith('.') ||
      /(?:^|\.)(?:localhost|local|invalid|test|onion|internal|home\.arpa)$/u.test(url.hostname)) {
    throw new Error('An HTTPS address on a public host is required.');
  }
  return url;
}

export function managedUrl(input: unknown): URL {
  const url = publicHttpsUrl(input);
  if (url.href.includes('?') || url.href.includes('#')) {
    throw new Error('Managed downloads require a direct link without a query or fragment.');
  }
  return url;
}

type Headers = Record<string, string | string[] | undefined>;
export type TransportResponse = {
  status: number;
  headers: Headers;
  body: Readable;
  protocol: 'http/1.1' | 'h2';
};

export type TransferClient = {
  request(url: URL, method: 'GET' | 'HEAD', headers: Record<string, string>, signal: AbortSignal): Promise<TransportResponse>;
  close(): void;
};

async function resolvePublicAddress(hostname: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const addresses = await lookup(hostname, { all: true });
  signal.throwIfAborted();
  if (!addresses.length || !addresses.every((entry) => isPublicAddress(entry.address))) {
    throw new Error('The host resolved to a non-public address.');
  }
  return addresses.find((entry) => entry.family === 4) ?? addresses[0]!;
}

export function header(headers: Headers, name: string): string | undefined {
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
}

export async function createPublicClient(url: URL, signal: AbortSignal, preferHttp2 = true): Promise<TransferClient> {
  const allowed = publicHttpsUrl(url.href);
  const { address, family } = await resolvePublicAddress(allowed.hostname, signal);
  return openPinnedTlsClient(allowed, { address, family, port: 443 }, signal, preferHttp2);
}

export async function openPinnedTlsClient(allowed: URL, peer: {
  address: string; family: number; port: number; ca?: Buffer;
}, signal: AbortSignal, preferHttp2 = true): Promise<TransferClient> {
  const { address, family, port, ca } = peer;
  let socket: TLSSocket | undefined;
  let http2: ClientHttp2Session | undefined;
  const agent = new Agent({ keepAlive: true, maxSockets: 4, maxTotalSockets: 4 });
  if (preferHttp2) {
    socket = await new Promise<TLSSocket>((resolve, reject) => {
      const establish = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
      const candidate = connectTls({
        host: address, port, servername: allowed.hostname, ca,
        minVersion: 'TLSv1.2', rejectUnauthorized: true, ALPNProtocols: ['h2', 'http/1.1'],
      });
      const cancel = () => candidate.destroy(new Error('TLS connection cancelled.'));
      const cleanup = () => establish.removeEventListener('abort', cancel);
      candidate.once('error', (error) => { cleanup(); reject(error); });
      candidate.once('secureConnect', () => { cleanup(); resolve(candidate); });
      establish.addEventListener('abort', cancel, { once: true });
      if (establish.aborted) cancel();
    });
    if (socket.alpnProtocol === 'h2') {
      const established = socket;
      http2 = connectHttp2(allowed.origin, { createConnection: () => established });
      http2.on('error', () => http2?.destroy());
      http2.on('goaway', () => http2?.close());
    } else {
      socket.destroy();
    }
  }
  return {
    async request(target, method, requestHeaders, requestSignal) {
      if (target.origin !== allowed.origin || target.username || target.password || target.hash) {
        throw new Error('Redirects require a new validated connection.');
      }
      const current = AbortSignal.any([requestSignal, AbortSignal.timeout(120_000)]);
      current.throwIfAborted();
      const headers = { 'accept-encoding': 'identity', ...requestHeaders };
      const path = target.pathname + target.search;
      if (http2) {
        const connection = http2;
        return new Promise((resolve, reject) => {
          const stream = connection.request({ ':method': method, ':path': path, ...headers }, {
            endStream: true, signal: current,
          });
          stream.setTimeout(15_000, () => stream.destroy(new Error('Download stream timed out.')));
          stream.on('error', reject);
          stream.once('close', () => reject(new Error('The HTTP/2 stream closed before its headers arrived.')));
          stream.once('response', (response) => {
            const result: Headers = {};
            for (const [name, value] of Object.entries(response)) {
              if (typeof value === 'string' || Array.isArray(value)) result[name] = value;
            }
            resolve({ status: Number(response[':status']), headers: result, body: stream, protocol: 'h2' });
          });
        });
      }
      return new Promise((resolve, reject) => {
        const request = httpsRequest({
          hostname: address, family, port, servername: allowed.hostname, ca,
          method, path, headers: { ...headers, host: allowed.host }, agent,
          minVersion: 'TLSv1.2', rejectUnauthorized: true, signal: current,
        }, (response) => {
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: response, protocol: 'http/1.1' });
        });
        request.setTimeout(15_000, () => request.destroy(new Error('Download stream timed out.')));
        request.on('error', reject);
        request.end();
      });
    },
    close() {
      agent.destroy();
      http2?.destroy();
      socket?.destroy();
    },
  };
}

export async function readBounded(body: Readable, bytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > bytes) throw new Error('The response exceeded the allowed byte limit.');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, length);
}

export async function fetchPublicJson(url: URL, options: {
  signal: AbortSignal;
  maximum?: number;
  headers?: Record<string, string>;
}) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(15_000)]);
  const client = await createPublicClient(url, signal, false);
  try {
    const response = await client.request(url, 'GET', { accept: 'application/json', ...options.headers }, signal);
    if (response.status !== 200 || !/^application\/(?:[\w.+-]+\+)?json\b/iu.test(header(response.headers, 'content-type') ?? '')) {
      response.body.destroy();
      throw new Error(`The source returned HTTP ${response.status} or an unexpected content type.`);
    }
    return JSON.parse((await readBounded(response.body, options.maximum ?? 1_048_576)).toString('utf8')) as unknown;
  } finally {
    client.close();
  }
}
