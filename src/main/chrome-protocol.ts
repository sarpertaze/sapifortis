import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { protocol, type Session } from 'electron';

export const chromeUrl = 'sapifortis://app/renderer.html';

const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data: blob:",
  "worker-src 'self' blob:", "connect-src 'self' blob:",
  "frame-src 'none'", "object-src 'none'", "base-uri 'none'",
  "frame-ancestors 'none'", "form-action 'none'",
].join('; ');

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

export function registerChromeScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'sapifortis',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true },
  }]);
}

export function serveChrome(session: Session, directory: string): void {
  session.protocol.handle('sapifortis', async (request) => {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const allowedPath = pathname === '/renderer.html' || /^\/assets\/[\w.-]+$/.test(pathname);
    if (url.host !== 'app' || url.username || url.password || url.search ||
      !allowedPath || !['HEAD', 'GET'].includes(request.method)) return new Response(null, { status: 404 });

    const extension = path.extname(pathname);
    if (!Object.hasOwn(mime, extension)) return new Response(null, { status: 404 });
    try {
      const bytes = await readFile(path.join(directory, pathname.slice(1)));
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), { headers: {
        'Content-Type': mime[extension],
        'Content-Security-Policy': csp,
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
