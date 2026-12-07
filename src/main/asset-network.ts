import { Readable } from 'node:stream';
import { net, type Session } from 'electron';
import { AssetError, type AssetFetch } from './asset-transfer';

const requestHeaderNames = new Set(['accept', 'accept-encoding', 'range', 'if-range']);
const responseHeaderNames = new Set(['accept-ranges', 'cache-control', 'content-encoding', 'content-length', 'content-range', 'content-type', 'etag', 'link', 'retry-after', 'vary']);
const noResponseBody = new Set([204, 205, 304]);

function responseHeaders(raw: Record<string, string | string[]>): Headers {
  const headers = new Headers();
  for (const [name, values] of Object.entries(raw)) {
    if (!responseHeaderNames.has(name.toLowerCase())) continue;
    for (const value of Array.isArray(values) ? values : [values]) headers.append(name, value);
  }
  return headers;
}

function networkFailure(error: Error): AssetError {
  const code = error.message.match(/\bERR_[A-Z_]{1,60}\b/u)?.[0];
  return new AssetError(code ? `The distributor could not be reached (${code}).` : 'The distributor connection could not be opened or read.');
}

export function chromiumAssetFetch(assets: Session, allowHttpsPort = false): AssetFetch {
  return async (target, options) => {
    const signal = options.signal;
    signal?.throwIfAborted();
    const method = options.method ?? 'GET';
    if (target.protocol !== 'https:' || target.username || target.password || (!allowHttpsPort && target.port) || options.body ||
        (method !== 'GET' && method !== 'HEAD')) throw new AssetError('Unsupported asset request.');
    const headers = Object.fromEntries([...new Headers(options.headers)]
      .filter(([name]) => requestHeaderNames.has(name)));
    return new Promise<Response>((resolve, reject) => {
      // Session.fetch rejects manual redirects before returning their headers.
      // Report each hop here so the shared transfer policy can review it first.
      const request = net.request({
        url: target.href, method, session: assets, redirect: 'manual', credentials: 'omit',
        referrerPolicy: 'no-referrer', cache: 'no-store', headers,
      });
      let response: Readable | undefined;
      let resolved = false;
      const detach = () => signal?.removeEventListener('abort', stop);
      const fail = (error: Error) => {
        detach();
        if (resolved) response?.destroy(error);
        else {
          resolved = true;
          reject(error);
        }
        request.abort();
      };
      const stop = () => fail(signal?.reason instanceof Error ? signal.reason : new AssetError('The download was stopped.'));
      request.on('login', (_info, respond) => respond());
      request.on('error', error => fail(networkFailure(error)));
      request.on('redirect', (status, _method, location, raw) => {
        if (resolved) return;
        try {
          const observed = responseHeaders(raw);
          observed.set('location', location);
          const redirect = new Response(null, { status, headers: observed });
          resolved = true;
          detach();
          resolve(redirect);
          // Continuing the current request would bypass the next-hop allowlist.
          request.abort();
        } catch { fail(new AssetError('The distributor returned an invalid redirect.')); }
      });
      request.on('response', incoming => {
        try {
          if (!(incoming instanceof Readable)) throw new AssetError('The Chromium asset stream is unavailable.');
          response = incoming;
          response.once('end', detach);
          response.on('error', detach);
          response.once('close', () => {
            detach();
            if (!response?.readableEnded) request.abort();
          });
          incoming.once('aborted', () => response?.destroy(new AssetError('The distributor transfer was interrupted.')));
          const skip = method === 'HEAD' || noResponseBody.has(incoming.statusCode);
          const body = skip ? null : Readable.toWeb(response, {
            strategy: { highWaterMark: 256 * 1024, size: (chunk: Uint8Array) => chunk.byteLength },
          }) as unknown as ReadableStream<Uint8Array>;
          const result = new Response(body, { status: incoming.statusCode, headers: responseHeaders(incoming.headers) });
          resolved = true;
          if (skip) response.resume();
          resolve(result);
        } catch (error) {
          fail(error instanceof AssetError ? error : new AssetError('The distributor returned an invalid response.'));
        }
      });
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      else request.end();
    });
  };
}
