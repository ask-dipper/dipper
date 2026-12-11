#!/usr/bin/env node
// Runs the dipper command (cli.ts) on this process's arguments, printing to its terminal.
import { main, type Io } from "./cli.ts";

export const terminal: Io = {
  out: (text) => {
    console.log(text);
  },
  err: (text) => {
    console.error(text);
  },
  streams: { input: process.stdin, output: process.stdout },
};

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), terminal);
}
