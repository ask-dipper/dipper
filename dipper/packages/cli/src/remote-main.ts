#!/usr/bin/env node
// The dipper command people install on their own computer, which only talks to a Dipper on another
// machine. The web server bundles it into one file and serves it at /cli/dipper.mjs
// (packages/server/src/cli-download.ts), so it reaches nothing that needs a stack: no command
// registry, Cube, DuckDB or Postgres.
import { runShared } from "./shared-main.ts";
import { terminal } from "./terminal.ts";

process.exitCode = await runShared(process.argv.slice(2), terminal);
