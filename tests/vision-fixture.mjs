import { crc32, deflateSync } from 'node:zlib';

function pngChunk(type, data) {
  const nameAndData = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(nameAndData));
  return Buffer.concat([length, nameAndData, crc]);
}

export function colorPng(rgb, size = 224) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.alloc(size * 3 + 1);
  for (let offset = 1; offset < row.length; offset += 3) row.set(rgb, offset);
  const raster = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raster)), pngChunk('IEND', Buffer.alloc(0))]);
}
