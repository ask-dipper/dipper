// The process's own terminal.
import type { Io } from "./io.ts";

export const terminal: Io = {
  out: (text) => {
    console.log(text);
  },
  err: (text) => {
    console.error(text);
  },
  prompt: (text) => {
    process.stderr.write(text);
  },
  streams: { input: process.stdin, output: process.stdout },
};
