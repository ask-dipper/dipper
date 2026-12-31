// Pure-TypeScript ZIP archive reader (Store + Deflate via Web DecompressionStream) for .pptx import.

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function findEocd(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (readU32(view, i) === EOCD_SIG) {
      return i;
    }
  }
  throw new Error("Invalid ZIP archive: end of central directory not found.");
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

interface ZipRecord {
  readonly name: string;
  readonly method: number;
  readonly compSize: number;
  readonly localOffset: number;
}

function readCentralDirectory(bytes: Uint8Array, view: DataView, eocd: number): ZipRecord[] {
  const count = readU16(view, eocd + 10);
  let cursor = readU32(view, eocd + 16);
  const decoder = new TextDecoder();
  const records: ZipRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > bytes.length || readU32(view, cursor) !== CD_SIG) {
      break;
    }
    const method = readU16(view, cursor + 10);
    const compSize = readU32(view, cursor + 20);
    const nameLen = readU16(view, cursor + 28);
    const extraLen = readU16(view, cursor + 30);
    const commentLen = readU16(view, cursor + 32);
    const localOffset = readU32(view, cursor + 42);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    records.push({ name, method, compSize, localOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return records;
}

/** Unpacks a ZIP archive into a map of entry path -> raw bytes (supports Store and Deflate). */
export async function unzipArchive(bytes: Uint8Array): Promise<ReadonlyMap<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(bytes, view);
  const records = readCentralDirectory(bytes, view, eocd);
  const out = new Map<string, Uint8Array>();

  for (const rec of records) {
    if (rec.localOffset + 30 > bytes.length || readU32(view, rec.localOffset) !== LFH_SIG) {
      continue;
    }
    const nameLen = readU16(view, rec.localOffset + 26);
    const extraLen = readU16(view, rec.localOffset + 28);
    const start = rec.localOffset + 30 + nameLen + extraLen;
    const slice = bytes.subarray(start, start + rec.compSize);
    if (rec.method === 0) {
      out.set(rec.name, new Uint8Array(slice));
    } else if (rec.method === 8) {
      out.set(rec.name, await inflateRaw(slice));
    }
  }
  return out;
}

/** Decodes a ZIP entry as UTF-8 text if present. */
export function readZipText(
  entries: ReadonlyMap<string, Uint8Array>,
  path: string,
): string | undefined {
  const raw = entries.get(path);
  return raw === undefined ? undefined : new TextDecoder().decode(raw);
}
