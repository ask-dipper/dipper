// What the commands that change a client's machine need to know about where they run.
import { statSync } from "node:fs";
import { git, REPO, ROOT } from "../checks/files.ts";
import type { Context } from "./setup.ts";

export const isRoot = (): boolean => process.platform === "linux" && process.getuid?.() === 0;

/** Whoever keeps this checkout looks after the machine, so they reach the client's ports too. */
export function contextHere(): Context {
  const keeper = statSync(ROOT).uid;
  return {
    commit: git(["-c", `safe.directory=${REPO}`, "rev-parse", "HEAD"]).trim(),
    admins: keeper === 0 ? [] : [keeper],
  };
}
