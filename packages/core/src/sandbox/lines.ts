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
  let held = Buffer.alloc(0);
  for await (const chunk of chunks) {
    held = Buffer.concat([held, chunk]);
    let end = held.indexOf(NEWLINE);
    while (end !== -1) {
      yield held.subarray(0, end).toString("utf8");
      held = held.subarray(end + 1);
      end = held.indexOf(NEWLINE);
    }
    if (held.byteLength > longest) {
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
