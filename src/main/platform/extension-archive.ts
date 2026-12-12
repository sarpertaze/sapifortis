import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';

export const maxArchive = 33 * 1024 * 1024;
const maxTree = 32 * 1024 * 1024;
const maxHeader = 256 * 1024;
const maxMembers = 2048;
const maxDepth = 12;
const maxManifest = 128 * 1024;
const reserved = /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/iu;
const forbiddenType = /\.(?:exe|msi|msp|dll|sys|com|scr|cpl|so|dylib|bat|cmd|ps1|vbs|hta|lnk|reg|pif|url|pem|pfx|p12|crx)$/iu;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const publisherPin = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf';

export type PackageFiles = Map<string, Buffer>;

const invalid = (reason: string): never => { throw new Error(`Extension package: ${reason}`); };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest();
export const shaHex = (bytes: Buffer) => sha(bytes).toString('hex');
const idChars = (bytes: Buffer) => [...bytes.toString('hex')].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');
export const extensionId = (input: Buffer) => idChars(sha(input).subarray(0, 16));

export function packageDigest(files: PackageFiles) {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) {
    hash.update(name).update('\0').update(sha(files.get(name)!));
  }
  return hash.digest('hex');
}

export function packagePath(path: string): string {
  const parts = path.split('/');
  if (parts.length > maxDepth || path.length > 400 || path !== path.normalize('NFC') ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>:"\\|?*]/u.test(path) ||
    parts.some((part) => part.length === 0 || part.length > 160 || /^\./u.test(part) || /[ .]$/u.test(part) || reserved.test(part))) {
    invalid('unsafe or ambiguous path.');
  }
  if (forbiddenType.test(parts.at(-1)!)) invalid('native executable, shortcut, or credential file.');
  return path;
}

class Members {
  private readonly entries = new Map<string, { path: string; directory: boolean; explicit: boolean }>();
  readonly files: PackageFiles = new Map();
  private expandedSize = 0;

  mark(name: string, directory: boolean) {
    packagePath(name);
    let parents = '';
    for (const part of name.split('/').slice(0, -1)) {
      parents = parents ? `${parents}/${part}` : part;
      this.register(parents, true, false);
    }
    this.register(name, directory, true);
    if (this.entries.size > maxMembers) invalid('too many archive members.');
  }

  private register(path: string, directory: boolean, explicit: boolean) {
    const key = path.toUpperCase();
    const known = this.entries.get(key);
    if (known) {
      if (known.path !== path || !known.directory || !directory || (known.explicit && explicit)) {
        invalid('duplicate or colliding archive path.');
      }
      known.explicit ||= explicit;
    } else this.entries.set(key, { path, directory, explicit });
  }

  remaining(size: number) {
    if (this.expandedSize + size > maxTree) invalid('expanded size exceeds 32 MiB.');
  }

  add(name: string, bytes: Buffer) {
    this.remaining(bytes.length);
    this.expandedSize += bytes.length;
    this.files.set(name, bytes);
  }
}

function sameStat(first: Stats, second: Stats) {
  return first.dev === second.dev && first.ino === second.ino && first.size === second.size &&
    first.mtimeMs === second.mtimeMs && first.ctimeMs === second.ctimeMs;
}

export async function readPackageFile(file: string, cap = maxArchive, expected?: Stats) {
  const selected = expected ?? await lstat(file);
  if (!selected.isFile() || selected.isSymbolicLink() || selected.nlink > 1 || selected.size > cap) {
    return invalid('selected file is unsafe or exceeds its size limit.');
  }
  const handle = await open(file, 'r');
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || !sameStat(actual, selected)) invalid('selected file changed while being opened.');
    const bytes = Buffer.alloc(actual.size);
    let start = 0;
    while (start < bytes.length) {
      const { bytesRead } = await handle.read(bytes, start, bytes.length - start, start);
      if (!bytesRead) invalid('selected file unexpectedly ended.');
      start += bytesRead;
    }
    if (!sameStat(actual, await handle.stat()) || !sameStat(actual, await lstat(file))) invalid('selected file changed while being read.');
    return bytes;
  } finally {
    await handle.close();
  }
}

export async function readPackageFolder(folder: string): Promise<PackageFiles> {
  const selected = await lstat(folder);
  if (!selected.isDirectory() || selected.isSymbolicLink()) return invalid('select a normal local directory.');
  const root = await realpath(folder);
  const members = new Members();
  const walk = async (directory: string, prefix: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const child = join(directory, entry.name);
      members.mark(name, entry.isDirectory());
      const expected = await lstat(child);
      if (entry.isSymbolicLink() || expected.isSymbolicLink()) invalid('symbolic links are forbidden.');
      if (relative(root, await realpath(child)) !== name.split('/').join(sep)) invalid('directory changed or redirected.');
      if (expected.isDirectory()) await walk(child, name);
      else {
        members.remaining(expected.size);
        const cap = name === 'manifest.json' ? maxManifest : maxTree;
        members.add(name, await readPackageFile(child, cap, expected));
      }
    }
  };
  await walk(root, '');
  if (await realpath(folder) !== root || !sameStat(selected, await lstat(folder))) invalid('selected directory changed.');
  return members.files;
}

function validateExtra(bytes: Buffer) {
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) invalid('malformed ZIP metadata.');
    const tag = bytes.readUInt16LE(offset);
    const length = bytes.readUInt16LE(offset + 2);
    offset += 4 + length;
    if (tag === 0x0001 || tag === 0x7075 || offset > bytes.length) invalid('unsupported ZIP metadata.');
  }
}

function endOfDirectory(zip: Buffer) {
  let found = -1;
  for (let index = zip.length - 22; index >= Math.max(0, zip.length - 65557); index--) {
    if (zip.readUInt32LE(index) === 0x06054b50 && index + 22 + zip.readUInt16LE(index + 20) === zip.length) {
      if (found !== -1) return invalid('ambiguous ZIP directory.');
      found = index;
    }
  }
  if (found < 0) return invalid('ZIP directory is missing.');
  return found;
}

export function readZip(zip: Buffer, allowWrapper = true): PackageFiles {
  if (zip.length > maxArchive) return invalid('ZIP exceeds 33 MiB.');
  const end = endOfDirectory(zip);
  const count = zip.readUInt16LE(end + 10);
  const centralStart = zip.readUInt32LE(end + 16);
  const centralSize = zip.readUInt32LE(end + 12);
  if (!count || count > maxMembers || zip.readUInt16LE(end + 8) !== count || zip.readUInt32LE(end + 4) !== 0 ||
    centralStart + centralSize !== end) return invalid('unsupported ZIP directory.');
  const members = new Members();
  const ranges: [number, number][] = [];
  let cursor = centralStart;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || zip.readUInt32LE(cursor) !== 0x02014b50) invalid('malformed ZIP member entry.');
    const flags = zip.readUInt16LE(cursor + 8);
    const compression = zip.readUInt16LE(cursor + 10);
    const crc = zip.readUInt32LE(cursor + 16);
    const stored = zip.readUInt32LE(cursor + 20);
    const expanded = zip.readUInt32LE(cursor + 24);
    const nameSize = zip.readUInt16LE(cursor + 28);
    const extraSize = zip.readUInt16LE(cursor + 30);
    const commentSize = zip.readUInt16LE(cursor + 32);
    const attributes = zip.readUInt32LE(cursor + 38);
    const local = zip.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameSize;
    cursor = nameEnd + extraSize + commentSize;
    if (cursor > end || !nameSize || (flags & ~0x80e) !== 0 || (compression !== 0 && compression !== 8) ||
      zip.readUInt16LE(nameStart - 12) !== 0) invalid('unsupported ZIP member metadata.');
    const encoded = zip.subarray(nameStart, nameEnd);
    if (!(flags & 0x800) && encoded.some((value) => value > 0x7f)) invalid('ZIP member name lacks a UTF-8 declaration.');
    const decoded = utf8.decode(encoded);
    const directory = decoded.endsWith('/');
    const name = directory ? decoded.slice(0, -1) : decoded;
    const mode = (attributes >>> 16) & 0xf000;
    if (mode !== 0 && mode !== (directory ? 0x4000 : 0x8000)) invalid('ZIP member is not a regular file or directory.');
    if (!directory && (attributes & 0x10)) invalid('ZIP member directory flags disagree.');
    members.mark(name, directory);
    validateExtra(zip.subarray(nameEnd, nameEnd + extraSize));

    if (local + 30 > centralStart || zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(local + 6) !== flags ||
      zip.readUInt16LE(local + 8) !== compression || zip.readUInt16LE(local + 26) !== nameSize) invalid('ZIP local header mismatch.');
    const localExtra = zip.readUInt16LE(local + 28);
    const body = local + 30 + nameSize + localExtra;
    let stop = body + stored;
    const rawEqual = () => zip.readUInt32LE(local + 14) === crc && zip.readUInt32LE(local + 18) === stored &&
      zip.readUInt32LE(local + 22) === expanded;
    if (stop > centralStart || !zip.subarray(local + 30, local + 30 + nameSize).equals(encoded)) invalid('ZIP member data is invalid.');
    validateExtra(zip.subarray(body - localExtra, body));
    if (flags & 0x8) {
      if (!rawEqual() && (zip.readUInt32LE(local + 14) || zip.readUInt32LE(local + 18) || zip.readUInt32LE(local + 22))) {
        invalid('ZIP streaming header values disagree.');
      }
      const signedDescriptor = stop + 16 <= centralStart && zip.readUInt32LE(stop) === 0x08074b50;
      if (signedDescriptor) stop += 4;
      if (stop + 12 > centralStart || zip.readUInt32LE(stop) !== crc || zip.readUInt32LE(stop + 4) !== stored ||
        zip.readUInt32LE(stop + 8) !== expanded) invalid('ZIP data descriptor mismatch.');
      stop += 12;
    } else if (!rawEqual()) invalid('ZIP sizes or checksum disagree.');
    ranges.push([local, stop]);
    if (directory && expanded !== 0) invalid('ZIP directory cannot contain file data.');
    if (name.split('/').at(-1) === 'manifest.json' && expanded > maxManifest) invalid('manifest exceeds 128 KiB.');
    members.remaining(expanded);
    const zipped = zip.subarray(body, body + stored);
    const bytes = compression === 8 ? inflateRawSync(zipped, { maxOutputLength: Math.max(1, expanded) }) : Buffer.from(zipped);
    if (bytes.length !== expanded || crc32(bytes) !== crc) invalid('ZIP checksum or expanded length mismatch.');
    if (!directory) members.add(name, bytes);
  }
  if (cursor !== end) invalid('unexpected ZIP directory data.');
  let lastEnd = 0;
  for (const [start, stop] of ranges.sort(([a], [b]) => a - b)) {
    if (start !== lastEnd) invalid('overlapping or unreferenced ZIP member data.');
    lastEnd = stop;
  }
  if (lastEnd !== centralStart) invalid('unexpected data before ZIP central directory.');

  if (!allowWrapper || members.files.has('manifest.json')) return members.files;
  const roots = new Set([...members.files.keys()].map((name) => name.split('/')[0]));
  const root = roots.size === 1 ? [...roots][0] : undefined;
  if (!root || !members.files.has(`${root}/manifest.json`)) return invalid('manifest is missing from the ZIP root or a single wrapper folder.');
  return new Map([...members.files].map(([path, bytes]) => [path.slice(root.length + 1), bytes]));
}

function varint(bytes: Buffer, from: number) {
  let value = 0;
  for (let i = 0; i < 5 && from + i < bytes.length; i++) {
    const octet = bytes[from + i];
    value += (octet & 0x7f) * 2 ** (7 * i);
    if (!(octet & 0x80) && value <= 0xffffffff && (i === 0 || octet !== 0)) return { value, end: from + i + 1 };
  }
  return invalid('malformed CRX3 field.');
}

function protoBytes(bytes: Buffer) {
  const fields = new Map<number, Buffer[]>();
  let start = 0;
  let count = 0;
  while (start < bytes.length) {
    const tag = varint(bytes, start);
    const field = Math.floor(tag.value / 8);
    if (tag.value % 8 !== 2 || field === 0 || ++count > 64) return invalid('unsupported CRX3 field.');
    const size = varint(bytes, tag.end);
    start = size.end + size.value;
    if (start > bytes.length || size.value === 0) return invalid('invalid CRX3 field length.');
    const list = fields.get(field) ?? [];
    list.push(bytes.subarray(size.end, start));
    fields.set(field, list);
  }
  return fields;
}

function single(map: Map<number, Buffer[]>, id: number) {
  const field = map.get(id);
  if (field?.length !== 1) return invalid('required CRX3 field is missing or repeated.');
  return field[0];
}

export function readCrx(crx: Buffer, requestedStoreId?: string) {
  if (crx.length < 34 || crx.length > maxArchive || crx.toString('ascii', 0, 4) !== 'Cr24' || crx.readUInt32LE(4) !== 3) {
    return invalid('invalid CRX3 preamble or file size.');
  }
  const size = crx.readUInt32LE(8);
  if (size > maxHeader || size + 12 >= crx.length) return invalid('CRX3 header exceeds its boundary.');
  const header = protoBytes(crx.subarray(12, 12 + size));
  const signedHeader = single(header, 10000);
  const hashPrefix = single(protoBytes(signedHeader), 1);
  if (hashPrefix.length !== 16) return invalid('CRX3 identity has an invalid length.');
  const id = idChars(hashPrefix);
  const zip = crx.subarray(12 + size);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signedHeader.length);
  const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signedHeader, zip]);
  let developerKey: Buffer | undefined;
  let publisher = false;
  for (const [tag, kind] of [[2, 'rsa'], [3, 'ec']] as const) {
    for (const proof of header.get(tag) ?? []) {
      const parts = protoBytes(proof);
      const spki = single(parts, 1);
      const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== kind || !key.export({ format: 'der', type: 'spki' }).equals(spki) ||
        !verify('sha256', signed, key, single(parts, 2))) return invalid('CRX3 signature verification failed.');
      const keyHash = sha(spki);
      if (keyHash.subarray(0, 16).equals(hashPrefix)) developerKey = spki;
      if (keyHash.toString('hex') === publisherPin) publisher = true;
    }
  }
  if (!developerKey) return invalid('CRX3 developer signature is missing.');
  if (requestedStoreId !== undefined && (requestedStoreId !== id || !publisher)) {
    return invalid('Chrome Web Store publisher proof or listing identity did not match.');
  }
  return { id, developerKey, publisher, files: readZip(zip, false), hash: shaHex(crx) };
}
