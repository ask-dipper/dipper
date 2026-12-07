// Writes events in order without letting a slow browser build an unbounded response buffer.
import type { ServerResponse } from "node:http";

const MAX_QUEUED_BYTES = 1024 * 1024;

interface SseWriter {
  readonly closed: () => boolean;
  /** Starts sending, after the route has sent the response headers. */
  readonly start: () => void;
  /** False for keep-alives, which are unnecessary while data waits to send. */
  readonly write: (chunk: string, queue?: boolean) => void;
}

export function sseWriter(response: ServerResponse): SseWriter {
  let started = false;
  let paused = false;
  let ended = false;
  let bytes = 0;
  const pending: { chunk: string; size: number }[] = [];

  const closed = () => ended || response.writableEnded || response.destroyed;
  const drain = (): void => {
    paused = false;
    while (started && !paused && !closed()) {
      const next = pending.shift();
      if (next === undefined) {
        return;
      }
      bytes -= next.size;
      paused = !response.write(next.chunk);
    }
  };
  response.on("drain", drain);
  response.once("close", () => {
    ended = true;
    pending.length = 0;
    response.off("drain", drain);
  });

  return {
    closed,
    start: () => {
      started = true;
      drain();
    },
    write: (chunk, queue = true) => {
      if (closed()) {
        return;
      }
      if (started && !paused) {
        paused = !response.write(chunk);
        return;
      }
      if (!queue) {
        return;
      }
      const size = Buffer.byteLength(chunk);
      // The initial snapshot is finite and may itself be larger than a live queue.
      if (started && bytes + size > MAX_QUEUED_BYTES) {
        // The client reconnects and reads the current answer rather than missing a delta.
        ended = true;
        response.destroy();
        return;
      }
      pending.push({ chunk, size });
      bytes += size;
    },
  };
}
