import type { WebContents } from 'electron';
import { httpUrl } from './policy';

// Run in the site's sandbox, never in the trusted browser shell. Keep normal
// origin and image restrictions, and pass only a small raster across the boundary.
async function rasterize(origin: string, sources: string[]) {
  if (location.origin !== origin) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  if (!context) return;
  for (const src of sources) {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.crossOrigin = 'anonymous';
    const timeout = setTimeout(() => image.removeAttribute('src'), 3000);
    try {
      image.src = src;
      await image.decode();
      if (!image.naturalWidth || image.naturalWidth > 2048 || image.naturalHeight > 2048) continue;
      context.drawImage(image, 0, 0, 32, 32);
      return canvas.toDataURL('image/png');
    } catch { /* Try another declared size or the site's conventional icon. */ }
    finally { clearTimeout(timeout); }
  }
}

export async function siteIcon(contents: WebContents, page: URL, urls: string[]) {
  const candidates = new Set<string>();
  for (const raw of urls.slice(0, 12)) {
    if (raw.length <= 32768 && /^data:image\/(?:png|gif|jpeg|webp|x-icon|vnd.microsoft.icon|svg\+xml)[;,]/iu.test(raw)) {
      candidates.add(raw);
    } else {
      const icon = raw.length <= 2048 && httpUrl(raw);
      if (icon && (icon.origin === page.origin || icon.protocol === 'https:')) candidates.add(icon.href);
    }
    if (candidates.size === 3) break;
  }
  candidates.add(page.origin + '/favicon.ico');
  const code = `(${rasterize.toString()})(${JSON.stringify(page.origin)},${JSON.stringify([...candidates])})`;
  const result: unknown = await contents.executeJavaScriptInIsolatedWorld(1014, [{ code }]);
  if (typeof result === 'string' && /^data:image\/png;base64,[a-zA-Z\d+/=]{1,12288}$/u.test(result)) return result;
}
