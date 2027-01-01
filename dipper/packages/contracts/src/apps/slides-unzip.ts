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

/** The file can't be brought in, for a reason of its own rather than a fault in Dipper. */
export class UnreadableFile extends Error {}

const notPowerPoint = (): UnreadableFile =>
  new UnreadableFile(
    "This isn't a PowerPoint (.pptx) file, or it is damaged. Save it again as .pptx and try again.",
  );

function findEocd(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (readU32(view, i) === EOCD_SIG) {
      return i;
    }
  }
  throw notPowerPoint();
}

/** The most an archive may hold unpacked. A small file can unpack to more than the server has. */
const MOST_BYTES = 200_000_000;

function tooLarge(most: number): UnreadableFile {
  return new UnreadableFile(
    `This PowerPoint file unpacks to more than ${String(Math.round(most / 1_000_000))} MB, so Dipper can't bring it in. Save it with smaller pictures and try again.`,
  );
}

/** Inflates one entry, stopping as soon as it passes `most` bytes, whatever size it claims. */
async function inflateRaw(compressed: Uint8Array, most: number): Promise<Uint8Array | undefined> {
  const copy = new Uint8Array(compressed);
  const stream: ReadableStream<Uint8Array> = new Blob([copy])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw notPowerPoint();
    });
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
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

/** The entry's bytes as the archive holds them, or undefined where its own header is missing. */
function packedBytes(bytes: Uint8Array, view: DataView, rec: ZipRecord): Uint8Array | undefined {
  if (rec.localOffset + 30 > bytes.length || readU32(view, rec.localOffset) !== LFH_SIG) {
    return undefined;
  }
  const nameLen = readU16(view, rec.localOffset + 26);
  const extraLen = readU16(view, rec.localOffset + 28);
  const start = rec.localOffset + 30 + nameLen + extraLen;
  return bytes.subarray(start, start + rec.compSize);
}

/** Stored as it is, or deflated. Any other way of packing an entry can't be read. */
const isReadable = ({ method }: ZipRecord): boolean => method === 0 || method === 8;

/**
 * Unpacks a ZIP archive into a map of entry path -> raw bytes (supports Store and Deflate). Refuses
 * one whose entries come to more than `most` bytes together.
 */
export async function unzipArchive(
  bytes: Uint8Array,
  most = MOST_BYTES,
): Promise<ReadonlyMap<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(bytes, view);
  const records = readCentralDirectory(bytes, view, eocd);
  const out = new Map<string, Uint8Array>();
  let unpacked = 0;

  for (const rec of records.filter(isReadable)) {
    const packed = packedBytes(bytes, view, rec);
    if (packed === undefined) {
      continue;
    }
    const raw =
      rec.method === 8 ? await inflateRaw(packed, most - unpacked) : new Uint8Array(packed);
    unpacked += raw?.byteLength ?? 0;
    if (raw === undefined || unpacked > most) {
      throw tooLarge(most);
    }
    out.set(rec.name, raw);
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
