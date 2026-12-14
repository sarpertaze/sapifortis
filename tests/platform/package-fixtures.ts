import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { crc32 } from 'node:zlib';

export function zipFixture(files: [string, Buffer, number?][]) {
  const entries: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const [name, bytes, type = 0x8000] of files) {
    const nameBytes = Buffer.from(name);
    const checksum = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    entries.push(local, nameBytes, bytes);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(type * 0x10000, 38);
    central.writeUInt32LE(offset, 42);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + bytes.length;
    centralSize += central.length + nameBytes.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, ...directory, eocd]);
}

function varint(value: number) {
  const bytes: number[] = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value = Math.floor(value / 128);
  }
  return Buffer.from([...bytes, value]);
}

function field(id: number, bytes: Buffer) {
  return Buffer.concat([varint(id * 8 + 2), varint(bytes.length), bytes]);
}

export function developerSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ type: 'spki', format: 'der' });
  const identity = field(1, createHash('sha256').update(key).digest().subarray(0, 16));
  return {
    key: key.toString('base64'),
    package(zip: Buffer) {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(identity.length);
      const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, identity, zip]);
      const proof = Buffer.concat([field(1, key), field(2, sign('sha256', signed, privateKey))]);
      const header = Buffer.concat([field(2, proof), field(10000, identity)]);
      const preamble = Buffer.alloc(12);
      preamble.write('Cr24');
      preamble.writeUInt32LE(3, 4);
      preamble.writeUInt32LE(header.length, 8);
      return Buffer.concat([preamble, header, zip]);
    },
  };
}
