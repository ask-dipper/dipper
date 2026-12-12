#!/usr/bin/env node
// Runs the dipper command (cli.ts) on this process's arguments, printing to its terminal.
import type { Io } from "./cli.ts";

export const terminal: Io = {
  out: (text) => {
    console.log(text);
  },
  err: (text) => {
    console.error(text);
  },
  streams: { input: process.stdin, output: process.stdout },
};

export async function runCli(args: string[]): Promise<number> {
  const { main } = await import("./cli.ts");
  return main(args, terminal);
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
