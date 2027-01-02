// A run's output as lines, never holding more than one line's limit, so a run that writes without
// end can't fill the server's memory.
import type { Readable } from "node:stream";
import { CommandError } from "../errors.ts";

const NEWLINE = 0x0a;

/** Each line the stream holds, without its newline. Throws once a line passes `longest` bytes. */
export async function* linesOf(stream: Readable, longest: number): AsyncGenerator<string> {
  // No encoding is set on the stream, so each chunk is a Buffer. A newline byte never falls
  // inside another character in UTF-8, so splitting on it never cuts one.
  const chunks: AsyncIterable<Buffer> = stream;
  // The start of a line whose end hasn't come, in the first `size` bytes of `held`. Its room doubles,
  // so a long line isn't copied again with each piece that arrives.
  let held = Buffer.alloc(0);
  let size = 0;
  const hold = (piece: Buffer): void => {
    if (size + piece.length > held.length) {
      const wider = Buffer.allocUnsafe(Math.max(size + piece.length, held.length * 2));
      held.copy(wider, 0, 0, size);
      held = wider;
    }
    piece.copy(held, size);
    size += piece.length;
  };
  for await (const chunk of chunks) {
    let start = 0;
    for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, start)) {
      hold(chunk.subarray(start, end));
      const line = held.toString("utf8", 0, size);
      size = 0;
      start = end + 1;
      yield line;
    }
    hold(chunk.subarray(start));
    if (size > longest) {
      throw tooLong(longest);
    }
  }
}

function tooLong(longest: number): CommandError {
  const mb = longest / (1024 * 1024);
  return new CommandError(
    "invalid_input",
    `The run stopped: it returned more than ${String(mb)} MB. Return less, such as a summary or fewer rows.`,
  );
}
