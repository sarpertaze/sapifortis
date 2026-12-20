import { domainToUnicode } from 'node:url';
import { httpUrl } from './policy';

export const permissions = ['microphone', 'camera', 'speaker-selection', 'geolocation', 'notifications', 'sound', 'cookies'] as const;
export type Permission = (typeof permissions)[number];
export type Rules = Partial<Record<Permission, 'allow' | 'block'>>;
export function kinds(permission: string, media?: string[]): Permission[] {
  if (permission === 'media') {
    if (!media?.length || media.some((type) => type !== 'audio' && type !== 'video')) return [];
    return [...new Set(media.map((type) => (type === 'audio' ? ('microphone' as const) : ('camera' as const))))];
  }
  return permission === 'speaker-selection' || permission === 'notifications' || permission === 'geolocation' ? [permission] : [];
}

export function verdict(keys: Permission[], rules: Rules, once: Set<string>) {
  if (!keys.length || keys.some((k) => rules[k] === 'block')) return 'deny';
  return keys.every((k) => rules[k] === 'allow' || once.has(k)) ? 'grant' : 'ask';
}

// Preserve the original encoding and order. Unknown application parameters may carry a signature.
export function cleanLink(raw: string) {
  const url = httpUrl(raw);
  if (
    !url ||
    /(?:auth|signin|sign-in|login|invite|callback|reset|pay|checkout|verify|confirm|token|password|download|redirect|session)/i.test(
      url.pathname,
    )
  )
    return raw;
  const query = raw.indexOf('?');
  if (query < 0 || !url.search) return raw;
  const hash = raw.indexOf('#');
  const entries = raw.slice(query + 1, hash < 0 ? undefined : hash).split('&');
  const keep: string[] = [];
  for (const entry of entries) {
    if (/^(?:utm_(source|medium|campaign|content|term)|fbclid|gclid|msclkid|mc_eid)=/i.test(entry)) continue;
    if (!/^(?:id|v|t|page|lang|q|search|list|index|start|category)=/i.test(entry)) return raw;
    keep.push(entry);
  }
  return raw.slice(0, query) + (keep.length ? '?' + keep.join('&') : '') + (hash < 0 ? '' : raw.slice(hash));
}

export function unusualHost(host: string) {
  const unicode = domainToUnicode(host);
  return (
    unicode
      .split('.')
      .some((label) => /\p{Script=Latin}/u.test(label) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(label)) ||
    (/^(?:www\.)?(?:goog[il1]e|paypa[i1]|micros0ft|arnazon)\./i.test(host) && !/^(?:www\.)?google\./i.test(host)) ||
    /^(?:www\.)?(?:google|microsoft|paypal|amazon|apple)\.com\..+\.[a-z]{2,}$/i.test(host)
  );
}

export function customDns(value: string) {
  const url = httpUrl(value);
  if (!url || url.protocol !== 'https:' || url.search || url.hash || url.pathname === '/' || value.length > 512) return;
  return url.href;
}

export function health(values: string[]) {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return {
    total: values.length,
    reused: values.filter((v) => counts.get(v)! > 1).length,
    short: values.filter((v) => [...v].length < 12).length,
  };
}

export function riskName(name: string) {
  const executable = /\.(exe|msi|msix|vbs|cmd|bat|ps1|scr|hta|js|jar|reg|lnk|url|com|pif|wsf|cpl|dll|iso)$/i.test(
    name.trim(),
  );
  return {
    executable,
    misleading:
      /[\u202a-\u202e\u2066-\u2069]/u.test(name) ||
      (executable && /\.(pdf|docx?|xlsx?|jpe?g|png|txt|mp[34]|gif|zip)\./i.test(name)),
  };
}

export function parseDomains(data: string) {
  const hosts = new Set<string>();
  for (const raw of data.split('\n')) {
    const host = raw.trim().toLowerCase();
    if (!host || host.startsWith('#')) continue;
    if (!/^(?=.{3,253}$)(?:[a-z0-9_-]{1,63}\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host))
      throw Error('Invalid threat list');
    hosts.add(host);
  }
  return hosts;
}

export function listed(hosts: Set<string>, host: string) {
  if (!hosts.size) return false;
  const labels = host.replace(/\.$/, '').split('.');
  for (let i = 0; i < labels.length - 1; ++i) if (hosts.has(labels.slice(i).join('.'))) return true;
  return false;
}
