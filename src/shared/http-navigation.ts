import type { Settings } from './contracts';

export function httpException(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || /[\u0000-\u0020\u007f]/u.test(value)) return null;
  const url = URL.parse(value);
  return url?.protocol === 'http:' && !url.username && !url.password && url.href === `${url.origin}/` ? url.origin : null;
}

export function preferredHttps(value: string, mode: Settings['httpsMode'], exceptions: readonly string[]): string | null {
  if (mode === 'off') return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'http:' || url.username || url.password || exceptions.includes(url.origin)) return null;
  const host = url.hostname.replace(/\.$/u, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.(?:\d+\.){2}\d+$/u.test(host)) return null;
  url.protocol = 'https:';
  return url.href;
}
