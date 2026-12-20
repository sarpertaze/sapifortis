import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Session } from 'electron';
import { httpUrl } from './policy';

export const localScheme = 'sapifortis-local';
const origin = localScheme + '://document';
const invalid = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const asset = /\.(?:css|m?js|wasm|glb|gltf|bin|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|mp[34]|wav|ogg|webm)$/i;

function safeSegment(part: string) {
  return !!part && !invalid.test(part) && !/[<>:"/\\|?*]|[. ]$/u.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
}

// Only explicit Windows drive paths. Never resolve network shares, device names or alternate streams.
export function localHtml(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 8192 || invalid.test(value)) return;
  try {
    const url = /^file:\/\/\/[a-z]:\//i.test(value) && !value.includes('\\') ? new URL(value)
      : /^[a-z]:[\\/]/i.test(value) ? pathToFileURL(value, { windows: true }) : undefined;
    if (!url || url.host) return;
    const file = fileURLToPath(url, { windows: true });
    if (/^[a-z]:\\/i.test(file) && /\.html?$/i.test(file) &&
        file.slice(3).split('\\').every(safeSegment) && url.href.length <= 8192) return url;
  } catch { /* Invalid escape or encoded path separator. */ }
}

export function parseOpen(args: string[]) {
  const value = args.find(arg => arg.startsWith('--open='))?.slice(7);
  if (value !== undefined) return localHtml(value)?.href ?? (!invalid.test(value) ? httpUrl(value)?.href : undefined);
  for (const arg of args) {
    const file = localHtml(arg);
    if (file) return file.href;
  }
}

// The real directory is never given to the document. One ephemeral session serves one entry point.
export function localDocument(file: URL) {
  const source = fileURLToPath(file);
  const directory = path.dirname(source);
  const entry = file.pathname.slice(file.pathname.lastIndexOf('/'));
  const matches = (url: URL) => url.protocol === localScheme + ':' && url.host === 'document' &&
    !url.username && !url.password;
  return {
    href: origin + entry + file.search + file.hash,
    display(raw: string) {
      const url = URL.parse(raw);
      if (!url || !matches(url) || url.pathname !== entry) return;
      const shown = new URL(file);
      shown.search = url.search;
      shown.hash = url.hash;
      return shown.href;
    },
    register(partition: Session, net: Electron.Net) {
      partition.setPermissionCheckHandler(() => false);
      partition.setPermissionRequestHandler((_wc, _permission, done) => done(false));
      partition.setDisplayMediaRequestHandler((_req, done) => done(null));
      partition.on('will-download', event => event.preventDefault());
      partition.webRequest.onBeforeRequest((details, done) => {
        done({ cancel: !details.url.startsWith(origin + '/') && !/^(?:blob|data):/.test(details.url) });
      });
      partition.protocol.handle(localScheme, async request => {
        const missing = () => new Response(null, { status: 404 });
        try {
          const url = new URL(request.url);
          if (!matches(url) || !['GET', 'HEAD'].includes(request.method)) return missing();
          const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
          if (!parts.every(safeSegment) || (url.pathname !== entry && !asset.test(parts.at(-1)!))) return missing();
          let target = directory;
          for (const [index, part] of parts.entries()) {
            target = path.join(target, part);
            const info = await lstat(target);
            if (index === parts.length - 1 ? !info.isFile() : !info.isDirectory()) return missing();
          }
          const [base, resolved] = await Promise.all([realpath(directory), realpath(target)]);
          const relative = path.relative(base, resolved);
          if (path.isAbsolute(relative) || relative.startsWith('..' + path.sep) || relative === '..') return missing();
          const range = request.headers.get('range');
          const response = await net.fetch(pathToFileURL(resolved).href, {
            method: request.method, headers: range ? { Range: range } : undefined,
          });
          const headers = new Headers(response.headers);
          headers.set('Content-Security-Policy', "default-src 'self' data: blob: 'unsafe-inline' 'wasm-unsafe-eval'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'");
          headers.set('Referrer-Policy', 'no-referrer');
          if (url.pathname === entry) headers.set('Content-Type', 'text/html');
          if (/\.m?js$/i.test(target)) headers.set('Content-Type', 'text/javascript');
          return new Response(response.body, { status: response.status, headers });
        } catch {
          return missing();
        }
      });
    },
  };
}
