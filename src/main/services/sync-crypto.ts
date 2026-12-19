import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const magic = Buffer.from('SFS1');
const saltSize = 32;
const ivSize = 12;
const tagSize = 16;
const headerSize = magic.length + saltSize + ivSize;
const maxPlaintext = 64 * 1024 * 1024;
const maxEnvelope = maxPlaintext + 128 * 1024;
const label = Buffer.from('Sapifortis Sync v1/AES-256-GCM');

export function createKey(): string {
  return randomBytes(32).toString('base64url');
}

function decodeKey(key: string): Buffer {
  if (typeof key !== 'string' || key.length !== 43) throw Error('key');
  const raw = Buffer.from(key, 'base64url');
  if (raw.length !== 32 || raw.toString('base64url') !== key) throw Error('key');
  return raw;
}

export function vaultId(key: string): string {
  const raw = decodeKey(key);
  try {
    return createHash('sha256').update('Sapifortis Sync v1/vault/').update(raw).digest('hex').slice(0, 32);
  } finally { raw.fill(0); }
}

// Each independent object has a fresh subkey. Context is supplied by the trusted
// reader (provider, folder protocol version and vault-specific filename).
function parameters(key: string, header: Buffer, context: string) {
  if (!context || typeof context !== 'string' || context.length > 4096) throw Error('invalid');
  const aad = Buffer.concat([header, Buffer.from(context, 'utf8')]);
  const raw = decodeKey(key);
  try {
    const salt = header.subarray(magic.length, magic.length + saltSize);
    return { aad, iv: header.subarray(headerSize - ivSize), subkey: Buffer.from(hkdfSync('sha256', raw, salt, label, 32)) };
  } finally { raw.fill(0); }
}

export function seal(key: string, context: string, value: unknown): Buffer {
  const header = Buffer.concat([magic, randomBytes(saltSize + ivSize)]);
  const { aad, iv, subkey } = parameters(key, header, context);
  let plain: Buffer | undefined;
  let compressed: Buffer | undefined;
  try {
    const json = JSON.stringify(value);
    if (!json || Buffer.byteLength(json) > maxPlaintext) throw Error('invalid');
    plain = Buffer.from(json);
    compressed = deflateRawSync(plain, { level: 1, maxOutputLength: maxEnvelope - headerSize - tagSize });
    const cipher = createCipheriv('aes-256-gcm', subkey, iv, { authTagLength: tagSize });
    cipher.setAAD(aad);
    return Buffer.concat([header, cipher.update(compressed), cipher.final(), cipher.getAuthTag()]);
  } catch { throw Error('invalid'); }
  finally {
    subkey.fill(0);
    plain?.fill(0);
    compressed?.fill(0);
  }
}

export function unseal(key: string, context: string, data: Uint8Array): unknown {
  if (!(data instanceof Uint8Array) || data.byteLength <= headerSize + tagSize || data.byteLength > maxEnvelope)
    throw Error('invalid');
  const envelope = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (!envelope.subarray(0, magic.length).equals(magic)) throw Error('invalid');
  const { aad, iv, subkey } = parameters(key, envelope.subarray(0, headerSize), context);
  let compressed: Buffer | undefined;
  let plain: Buffer | undefined;
  try {
    const decipher = createDecipheriv('aes-256-gcm', subkey, iv, { authTagLength: tagSize });
    decipher.setAAD(aad);
    decipher.setAuthTag(envelope.subarray(-tagSize));
    compressed = decipher.update(envelope.subarray(headerSize, -tagSize));
    // AES-GCM emits the entire stream in update. Only final authenticates it.
    if (decipher.final().length) throw Error('invalid');
    plain = inflateRawSync(compressed, { maxOutputLength: maxPlaintext });
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch { throw Error('invalid'); }
  finally {
    subkey.fill(0);
    compressed?.fill(0);
    plain?.fill(0);
  }
}
