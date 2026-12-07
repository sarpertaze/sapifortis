import { app, type ConfigureHostResolverOptions } from 'electron';
import type { Settings, Snapshot } from '../shared/contracts';
import { isObject } from './policy';

const dnsServers = {
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
} satisfies Record<Settings['secureDnsProvider'], string>;

export function configureDns(settings: Settings): Snapshot['dns'] {
  const mode = settings.secureDnsMode;
  const provider = settings.secureDnsProvider;
  let available = true;
  if (mode !== 'system') {
    const options: ConfigureHostResolverOptions = { enableBuiltInResolver: true, secureDnsMode: mode };
    if (mode === 'secure') options.secureDnsServers = [dnsServers[provider]];
    try { app.configureHostResolver(options); } catch { available = false; }
  }
  return { mode, provider, available };
}

export async function graphicsStatus(): Promise<NonNullable<Snapshot['gpu']>> {
  const details = await app.getGPUInfo('complete').catch(() => null);
  const features = app.getGPUFeatureStatus() as unknown as Record<string, unknown>;
  const status = (key: string) => typeof features[key] === 'string' ? features[key] : 'unknown';
  const aux = isObject(details) && isObject(details.auxAttributes) ? details.auxAttributes : undefined;
  return {
    renderer: typeof aux?.glRenderer === 'string' ? aux.glRenderer : null,
    accelerated: app.isHardwareAccelerationEnabled(),
    canvas: status('2d_canvas'), rasterization: status('rasterization'), graphite: status('skia_graphite'),
  };
}
