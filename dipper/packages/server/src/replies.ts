// How a command's envelope and a dataset's CSV reach the browser, whichever thread wrote them.
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants, createGzip } from "node:zlib";
import type { Envelope } from "@dipper/core";
import type { Request, Response } from "express";

/** Fires when the browser disconnects, or has its reply. It may already have. */
export function closing(response: Response): AbortSignal {
  if (response.destroyed) {
    return AbortSignal.abort();
  }
  const stop = new AbortController();
  response.once("close", () => {
    stop.abort();
  });
  return stop.signal;
}

/** Allow only data rows, metric definitions, and custom app bundles. Other commands can return credentials. */
const COMPRESSIBLE = new Set([
  "dataset.run",
  "query.run",
  "metric.list",
  "app.custom.bundle",
  "app.custom.dataset",
  "app.custom.query",
]);

export async function sendReply(
  request: Request,
  response: Response,
  name: string,
  answer: Envelope,
): Promise<void> {
  if (!answer.ok || !COMPRESSIBLE.has(name)) {
    response.json(answer);
    return;
  }
  response.type("application/json");
  await sendData(request, response, JSON.stringify(answer));
}

/** Sends an envelope a worker wrote as JSON, as sendReply sends one from this thread. */
export async function sendBytes(
  request: Request,
  response: Response,
  { name, ok, body: bytes }: { name: string; ok: boolean; body: Uint8Array },
): Promise<void> {
  const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  response.type("application/json");
  if (ok && COMPRESSIBLE.has(name)) {
    await sendData(request, response, body);
  } else {
    response.send(body);
  }
}

const GZIP_MIN_BYTES = 16_384;

function belowGzipThreshold(data: string | Buffer): boolean {
  // UTF-8 uses at least one byte per code unit. Avoid scanning a large string on the main thread.
  return data.length < GZIP_MIN_BYTES && Buffer.byteLength(data) < GZIP_MIN_BYTES;
}

/** Stream at the browser's pace. CSV has no known length, so never collect it to check the size. */
export async function sendData(
  request: Request,
  response: Response,
  data: string | Buffer | AsyncIterable<string>,
): Promise<void> {
  response.vary("Accept-Encoding");
  response.setHeader("cache-control", "no-store");
  const gzip = request.acceptsEncodings("gzip", "identity") === "gzip";
  const whole = typeof data === "string" || Buffer.isBuffer(data);
  if (whole && (!gzip || belowGzipThreshold(data))) {
    response.send(data);
    return;
  }
  // Let Node encode each piece before writing it. A string can cross the socket's
  // high water mark in UTF-8 bytes alone, leaving the response waiting for drain.
  const source = Readable.from(data, { objectMode: false, highWaterMark: 1 });
  try {
    if (gzip) {
      response.setHeader("content-encoding", "gzip");
      // Flush each CSV chunk so even a highly repetitive page reaches the browser before the next.
      const flush = whole ? constants.Z_NO_FLUSH : constants.Z_SYNC_FLUSH;
      await pipeline(source, createGzip({ level: constants.Z_BEST_SPEED, flush }), response);
    } else {
      await pipeline(source, response);
    }
  } catch (error) {
    response.destroy(error instanceof Error ? error : new Error(String(error)));
  }
}
