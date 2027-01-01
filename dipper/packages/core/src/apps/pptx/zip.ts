// Minimal pure-TypeScript ZIP archive builder (store mode, CRC32) for browser and Node .pptx export.

export interface ZipEntry {
  readonly path: string;
  readonly data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value & 0xffff, true);
}

function writeU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function localHeader(nameBytes: Uint8Array, crc: number, size: number): Uint8Array {
  const header = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(header.buffer);
  writeU32(view, 0, 0x04034b50);
  writeU16(view, 4, 20);
  writeU16(view, 6, 0);
  writeU16(view, 8, 0);
  writeU16(view, 10, 0x0000);
  writeU16(view, 12, 0x599e);
  writeU32(view, 14, crc);
  writeU32(view, 18, size);
  writeU32(view, 22, size);
  writeU16(view, 26, nameBytes.length);
  header.set(nameBytes, 30);
  return header;
}

function centralHeader(
  nameBytes: Uint8Array,
  crc: number,
  size: number,
  localOffset: number,
): Uint8Array {
  const header = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(header.buffer);
  writeU32(view, 0, 0x02014b50);
  writeU16(view, 4, 20);
  writeU16(view, 6, 20);
  writeU16(view, 8, 0);
  writeU16(view, 10, 0);
  writeU16(view, 12, 0x0000);
  writeU16(view, 14, 0x599e);
  writeU32(view, 16, crc);
  writeU32(view, 20, size);
  writeU32(view, 24, size);
  writeU16(view, 28, nameBytes.length);
  writeU32(view, 42, localOffset);
  header.set(nameBytes, 46);
  return header;
}

function endRecord(count: number, centralSize: number, centralOffset: number): Uint8Array {
  const record = new Uint8Array(22);
  const view = new DataView(record.buffer);
  writeU32(view, 0, 0x06054b50);
  writeU16(view, 8, count);
  writeU16(view, 10, count);
  writeU32(view, 12, centralSize);
  writeU32(view, 16, centralOffset);
  return record;
}

/** Packs UTF-8/binary entries into a standard ZIP archive. */
export function buildZip(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    const local = localHeader(nameBytes, crc, entry.data.length);
    const central = centralHeader(nameBytes, crc, entry.data.length, offset);
    chunks.push(local, entry.data);
    centrals.push(central);
    offset += local.length + entry.data.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = endRecord(entries.length, centralSize, offset);
  const total = offset + centralSize + end.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...chunks, ...centrals, end]) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output;
}

/** Encodes a UTF-8 string into a ZipEntry. */
export function textZipEntry(path: string, content: string): ZipEntry {
  return { path, data: new TextEncoder().encode(content) };
}
