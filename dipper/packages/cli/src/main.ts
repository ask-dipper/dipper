#!/usr/bin/env node
// Runs the dipper command (cli.ts) on this process's arguments, printing to its terminal.
import { terminal } from "./terminal.ts";

export async function runCli(args: string[]): Promise<number> {
  const { main } = await import("./cli.ts");
  return main(args, terminal);
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
