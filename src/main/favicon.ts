import type { Session } from 'electron';

const maxSize = 98_304;

export async function readFavicon(session: Session, url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await session.fetch(url, {
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_500)]),
    });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxSize) return null;
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks);
      let mime: string;
      if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) mime = 'png';
      else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'jpeg';
      else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') mime = 'webp';
      else return null;
      return `data:image/${mime};base64,${bytes.toString('base64')}`;
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    return null;
  }
}
