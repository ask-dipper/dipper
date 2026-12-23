// Asks the person at the terminal, on stderr, so stdout still carries only the command's result.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import type { Prompter } from "./key-input.ts";

/** Takes what readline would echo, so a key being typed or pasted never shows. */
const nowhere = (): Writable =>
  new Writable({
    write: (_chunk, _encoding, done) => {
      done();
    },
  });

/** One answer, or undefined when the person presses Ctrl-C or Ctrl-D. */
async function ask(question: string, hidden: boolean): Promise<string | undefined> {
  const cancelled = new AbortController();
  const lines = createInterface({
    input: process.stdin,
    output: hidden ? nowhere() : process.stderr,
    terminal: true,
    historySize: 0,
  });
  lines.once("SIGINT", () => {
    cancelled.abort();
  });
  lines.once("close", () => {
    cancelled.abort();
  });
  if (hidden) {
    process.stderr.write(question);
  }
  try {
    return await lines.question(hidden ? "" : question, { signal: cancelled.signal });
  } catch (error) {
    if (cancelled.signal.aborted) {
      return undefined;
    }
    throw error;
  } finally {
    lines.close();
    if (hidden) {
      process.stderr.write("\n");
    }
  }
}

export const terminalPrompt: Prompter = {
  text: async (question) => ask(question, false),
  hidden: async (question) => ask(question, true),
};
