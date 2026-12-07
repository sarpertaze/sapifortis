import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { net, session, type Session } from 'electron';
import { braveSubscriptionHeader, researchHeaders, researchResponseLimit, researchUrl, resolveResearchAddress, verifyResearchResponse, type ResearchFormat, type ResearchRead } from './transport';

const loopback = '127.0.0.1';
const tunnelByteLimit = 1_500_000;

// Chromium authenticates origin TLS over this tunnel. The guard never chooses a host
// or an address from CONNECT headers and the random credential never reaches the origin.
async function startPinnedTunnel(url: URL, address: string, authorize: () => void, signal: AbortSignal) {
  const user = 'sapifortis';
  const secret = randomBytes(32).toString('hex');
  const expected = Buffer.from('Basic ' + Buffer.from(`${user}:${secret}`).toString('base64'));
  const realm = 'sapifortis-' + randomBytes(12).toString('hex');
  const sockets = new Set<Duplex>();
  let opened = false;
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 1500, headersTimeout: 1500 }, (_request, response) => {
    response.writeHead(405, { Connection: 'close' }).end();
  });
  server.maxConnections = 4;
  server.on('clientError', (_error, socket) => socket.destroy());
  function track(socket: Duplex) {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  }
  function close() {
    for (const socket of sockets) socket.destroy();
    if (server.listening) server.close();
    signal.removeEventListener('abort', close);
  }
  server.on('connection', track);
  server.on('connect', (request, downstream, buffered) => {
    if (request.url !== `${url.hostname}:443` || buffered.length || opened || signal.aborted) return downstream.destroy();
    const supplied = Buffer.from(request.headers['proxy-authorization'] ?? '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      downstream.end(`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="${realm}"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
      return;
    }
    try { authorize(); } catch { return downstream.destroy(); }
    opened = true;
    // `address` is a validated IP literal. No proxy, name resolution or route override follows.
    const upstream = connect({ host: address, port: 443, family: 4 });
    track(upstream);
    downstream.once('close', () => upstream.destroy());
    upstream.once('error', () => downstream.destroy());
    upstream.once('close', () => downstream.destroy());
    upstream.once('connect', () => {
      try { signal.throwIfAborted(); authorize(); } catch { upstream.destroy(); return; }
      downstream.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      let bytes = 0;
      const count = (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > tunnelByteLimit) { upstream.destroy(); downstream.destroy(); }
      };
      downstream.on('data', count);
      upstream.on('data', count);
      downstream.pipe(upstream).pipe(downstream);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: loopback, port: 0, exclusive: true }, () => resolve());
  });
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) { close(); signal.throwIfAborted(); }
  const { port } = server.address() as AddressInfo;
  return { port, user, secret, realm, close, wasUsed: () => opened };
}

export function createChromiumResearchTransport(): ResearchRead {
  let isolated: Session | undefined;
  let activeUrl: string | undefined;
  let activeBraveKey: string | undefined;
  function acquireSession(): Session {
    if (isolated) return isolated;
    isolated = session.fromPartition('sapifortis-ai-research', { cache: false });
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.on('will-download', (event) => event.preventDefault());
    isolated.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !activeUrl || details.url !== activeUrl || details.method !== 'GET' }));
    isolated.webRequest.onBeforeSendHeaders((details, answer) => {
      const headers = { ...details.requestHeaders };
      for (const name of Object.keys(headers)) {
        if (['authorization', 'cookie', 'referer', 'origin', 'accept-language', 'x-subscription-token'].includes(name.toLowerCase())) delete headers[name];
      }
      if (activeBraveKey && details.url === activeUrl && details.method === 'GET') headers[braveSubscriptionHeader] = activeBraveKey;
      answer({ requestHeaders: headers });
    });
    return isolated;
  }

  return async (target, format, signal, authorize, braveKey) => {
    if (activeUrl) throw new Error('Another web research request is active');
    const url = researchUrl(target.href);
    const headers = researchHeaders(format, url, braveKey);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    deadline.throwIfAborted();
    authorize();
    activeUrl = url.href;
    activeBraveKey = braveKey;
    let sandbox: Session | undefined;
    let tunnel: Awaited<ReturnType<typeof startPinnedTunnel>> | undefined;
    try {
      const address = await resolveResearchAddress(url, deadline);
      authorize();
      tunnel = await startPinnedTunnel(url, address, authorize, deadline);
      sandbox = acquireSession();
      await sandbox.closeAllConnections();
      await sandbox.setProxy({ mode: 'fixed_servers', proxyRules: `http://${loopback}:${tunnel.port}`, proxyBypassRules: '<-loopback>' });
      if (await sandbox.resolveProxy(url.href) !== `PROXY ${loopback}:${tunnel.port}`) throw new Error('The Chromium research route is unavailable');
      deadline.throwIfAborted();
      authorize();
      return await chromiumRead(sandbox, url, format, tunnel, deadline, authorize, headers, braveKey !== undefined);
    } finally {
      activeBraveKey = undefined;
      tunnel?.close();
      await sandbox?.closeAllConnections().catch(() => undefined);
      activeUrl = undefined;
    }
  };
}

function chromiumRead(sandbox: Session, url: URL, format: ResearchFormat, tunnel: Awaited<ReturnType<typeof startPinnedTunnel>>,
  signal: AbortSignal, authorize: () => void, headers: Record<string, string>, brave: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = net.request({ url: url.href, method: 'GET', session: sandbox, credentials: 'omit', redirect: 'manual',
      referrerPolicy: 'no-referrer', cache: 'no-store', headers });
    let settled = false;
    let challenged = false;
    const stop = () => finish(signal.reason instanceof Error ? signal.reason : new Error('AI web research authorization expired'));
    function finish(error?: Error, content?: string) {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', stop);
      if (error) { request.abort(); reject(error); }
      else resolve(content ?? '');
    }
    request.on('login', (authInfo, callback) => {
      if (!challenged && authInfo.isProxy && authInfo.host === loopback && authInfo.port === tunnel.port && authInfo.realm === tunnel.realm) {
        try { signal.throwIfAborted(); authorize(); } catch { callback(); return; }
        challenged = true;
        callback(tunnel.user, tunnel.secret);
      } else callback();
    });
    request.on('redirect', () => finish(new Error('The provider redirected this request')));
    request.on('response', (response) => {
      try {
        authorize();
        if (!tunnel.wasUsed()) throw new Error('The Chromium research route was not verified');
        // Chromium decodes supported encodings. Count clear bytes below in addition to tunnel bytes.
        verifyResearchResponse(format, response.statusCode, response.headers, true, brave);
      } catch (error) { finish(error as Error); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        try { authorize(); } catch (error) { finish(error as Error); return; }
        bytes += chunk.length;
        if (bytes > researchResponseLimit) finish(new Error('The provider response exceeded the research limits'));
        else chunks.push(chunk);
      });
      response.on('end', () => finish(undefined, Buffer.concat(chunks).toString('utf8')));
      response.on('error', (error) => finish(error));
    });
    request.on('error', (error) => finish(error));
    // Electron 47 may close its writable request stream before the response starts.
    // Only incoming terminal events, a network error, or the deadline settle this request.
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    else request.end();
  });
}
