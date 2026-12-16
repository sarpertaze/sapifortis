import { net, type Session } from 'electron';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const shellUrl = 'sapifortis://app/index.html';
const headers = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()',
};

export function shellResource(request: Pick<Request, 'url' | 'method'>, bundleDirectory: string, assetDirectory: string) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  if (url.protocol !== 'sapifortis:' || url.host !== 'app' || url.username || url.password || url.search) return null;
  if (url.pathname === '/assets/backgrounds/Glass-Drift.webm' || url.pathname === '/assets/backgrounds/Molecular-Depth-Wide.webm') {
    return path.join(assetDirectory, 'backgrounds', path.basename(url.pathname));
  }
  if (url.pathname === '/index.html') return path.join(bundleDirectory, 'index.html');
  if (/^\/assets\/(branding|backgrounds|icons)\/[a-zA-Z0-9_.-]+\.(?:svg|png|ico)$/.test(url.pathname)) {
    return path.join(assetDirectory, url.pathname.slice('/assets/'.length));
  }
  if (url.pathname === '/assets/languages/core/help-routing.json') {
    return path.join(assetDirectory, 'languages', 'core', 'help-routing.json');
  }
  if (/^\/assets\/[a-zA-Z0-9_.-]+\.(?:js|css|mjs|wasm|woff2?|ttf)$/.test(url.pathname)) {
    return path.join(bundleDirectory, url.pathname.slice(1));
  }
  return null;
}

export function registerShell(session: Session, bundleDirectory: string, assetDirectory: string) {
  session.protocol.handle('sapifortis', async request => {
    const source = shellResource(request, bundleDirectory, assetDirectory);
    if (!source) return new Response('Not found', { status: 404, headers });
    try {
      if (!(await lstat(source)).isFile()) return new Response('Not found', { status: 404, headers });
      const range = source.endsWith('.webm') && request.headers.get('range');
      const response = await net.fetch(pathToFileURL(source).href, {
        method: request.method, headers: range ? { Range: range } : undefined,
      });
      const responseHeaders = new Headers(response.headers);
      for (const [key, value] of Object.entries(headers)) responseHeaders.set(key, value);
      if (source.endsWith('.webm')) responseHeaders.set('Content-Type', 'video/webm');
      if (source.endsWith('.mjs')) responseHeaders.set('Content-Type', 'text/javascript; charset=utf-8');
      return new Response(response.body, { status: response.status, headers: responseHeaders });
    } catch {
      return new Response('Not found', { status: 404, headers });
    }
  });
}
