// --out: the file a command's result holds, such as an app's PDF, a screenshot, or a dataset's
// CSV, written to a path, or to stdout with --out -, in place of its bytes inside JSON.
import { randomUUID } from "node:crypto";
import { createWriteStream, statSync } from "node:fs";
import { realpath, rename, rm } from "node:fs/promises";
import { Readable, Transform, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CallError, messageOf } from "./io.ts";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Dimensions {
  readonly width?: number;
  readonly height?: number;
  readonly pages?: number;
}

/** What --out prints in place of the file's bytes. */
type Written = Dimensions & {
  readonly path: string;
  readonly type: string;
  readonly size: number;
};

/** A file inside a result. */
interface HeldFile {
  readonly type: string;
  readonly bytes: Buffer;
}

function textAt(value: object, ...keys: string[]): string | undefined {
  return keys
    .map((key): unknown => Reflect.get(value, key))
    .find((found) => typeof found === "string");
}

function fileIn(value: object): HeldFile | undefined {
  const csv = textAt(value, "csv");
  if (csv !== undefined) {
    return { type: "text/csv", bytes: Buffer.from(csv, "utf8") };
  }
  const base64 = textAt(value, "base64");
  return base64 === undefined
    ? undefined
    : {
        type: textAt(value, "type", "mimeType") ?? "application/octet-stream",
        bytes: Buffer.from(base64, "base64"),
      };
}

/** The file a result is, or holds under one of its keys. */
export function heldFile(result: unknown): HeldFile | undefined {
  if (typeof result !== "object" || result === null) {
    return undefined;
  }
  const held: unknown[] = Object.values(result);
  for (const value of [result, ...held]) {
    const file = typeof value === "object" && value !== null ? fileIn(value) : undefined;
    if (file !== undefined) {
      return file;
    }
  }
  return undefined;
}

function pngDimensions(bytes: Buffer): Dimensions {
  const isPng =
    bytes.byteLength >= 24 &&
    bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.subarray(12, 16).toString("ascii") === "IHDR";
  return isPng ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : {};
}

function dimensionsOf({ type, bytes }: HeldFile): Dimensions {
  if (type === "image/png") {
    return pngDimensions(bytes);
  }
  if (type !== "application/pdf") {
    return {};
  }
  const pages = bytes.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g);
  return pages === null ? {} : { pages: pages.length };
}

/** Counts the bytes that pass. */
function counter(): { readonly through: Transform; readonly size: () => number } {
  let size = 0;
  const through = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.byteLength;
      done(null, chunk);
    },
  });
  return { through, size: () => size };
}

/** Sends the pieces to a file, which holds all of them or, after a failure, what it held before. */
async function replaceFile(
  pieces: Readable,
  through: Transform,
  { path, mode }: { readonly path: string; readonly mode: number | undefined },
): Promise<void> {
  const partial = `${path}.${randomUUID()}.partial`;
  const options = { flags: "wx", ...(mode === undefined ? {} : { mode: mode & 0o777 }) };
  try {
    await pipeline(pieces, through, createWriteStream(partial, options));
    await rename(partial, path);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/** Sends the pieces to the path. A link, a pipe or a device, such as /dev/null, stays what it is. */
async function toPath(pieces: Readable, through: Transform, path: string): Promise<void> {
  try {
    const there = statSync(path, { throwIfNoEntry: false });
    if (there === undefined || there.isFile()) {
      const file = there === undefined ? path : await realpath(path);
      await replaceFile(pieces, through, { path: file, mode: there?.mode });
    } else {
      await pipeline(pieces, through, createWriteStream(path));
    }
  } catch (error) {
    if (error instanceof Error && "syscall" in error && "path" in error) {
      throw new CallError("invalid_input", `Couldn't write ${path}: ${messageOf(error)}`);
    }
    throw error;
  }
}

/** Sends the pieces to stdout, whose reader, such as head, can stop before the end. */
async function toStdout(pieces: Readable, through: Transform, stdout: Writable): Promise<void> {
  // The pieces can fail with an error that looks the same, such as a lost connection.
  let failure: Error | undefined;
  const note = (error: Error) => {
    failure = error;
  };
  stdout.once("error", note);
  try {
    await pipeline(pieces, through, stdout, { end: false });
  } catch (error) {
    if (failure !== undefined) {
      throw new CallError("invalid_input", `Couldn't write the file to stdout: ${failure.message}`);
    }
    throw error;
  } finally {
    stdout.off("error", note);
  }
}

/** Writes a file as its pieces arrive, so its size has no limit. */
export async function writePieces(
  pieces: AsyncIterable<Uint8Array | string>,
  { path, type, stdout }: { path: string; type: string; stdout: Writable | undefined },
): Promise<Written> {
  const { through, size } = counter();
  const source = Readable.from(pieces, { objectMode: false });
  if (path !== "-") {
    await toPath(source, through, path);
  } else if (stdout === undefined) {
    throw new CallError("invalid_input", "There is no stdout to write the file to.");
  } else {
    await toStdout(source, through, stdout);
  }
  return { path, type, size: size() };
}

/** Writes a file from a result, and returns what to print in its place. */
export async function writeHeldFile(
  file: HeldFile,
  out: { readonly path: string; readonly stdout: Writable | undefined },
): Promise<Written> {
  const pieces = Readable.from([file.bytes]);
  return { ...(await writePieces(pieces, { ...out, type: file.type })), ...dimensionsOf(file) };
}
