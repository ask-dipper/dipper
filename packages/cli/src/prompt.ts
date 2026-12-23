// Asks the person at the terminal for a value. A secret isn't shown as it is typed, and neither
// kind is printed back or kept.
import { createInterface } from "node:readline";
import { type Readable, Writable } from "node:stream";
import { CallError } from "./io.ts";

/** A terminal a person types at. */
export interface Terminal {
  readonly input: Readable;
  /** Where the question is shown: stderr, so stdout holds only the result. */
  readonly show: (text: string) => void;
}

/** Whether someone can type at this stdin. */
export const isTerminal = (input: Readable): boolean => "isTTY" in input && input.isTTY === true;

/** Asks one question, and gives what was typed. Ctrl-C and Ctrl-D stop the command. */
export async function ask({ input, show }: Terminal, question: string): Promise<string> {
  // Readline turns off the terminal's own echo and echoes here instead, so nothing typed shows.
  const silent = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const lines = createInterface({ input, output: silent, terminal: true, historySize: 0 });
  show(question);
  try {
    return await new Promise<string>((resolve, reject) => {
      const stopped = () => {
        reject(new CallError("invalid_input", "Stopped. Nothing was saved."));
      };
      lines.once("line", resolve);
      lines.once("SIGINT", stopped);
      lines.once("close", stopped);
    });
  } finally {
    lines.close();
  }
}
