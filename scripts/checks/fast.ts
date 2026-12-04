// `pnpm check-fast`: every `check:` script except the heavy ones, which need gigabytes of memory
// and every core and so run in CI. A new check is light unless it is listed here. pnpm's script
// patterns can't exclude names, so this builds the pattern from package.json. Arguments pass
// through to `pnpm run`.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOT } from "./files.ts";

const PREFIX = "check:";
const HEAVY: readonly string[] = ["check:lint", "check:types", "check:test", "check:py-test"];

/** The `pnpm run` pattern for the light checks among these script names. */
export function fastChecks(scripts: readonly string[]): string {
  const missing = HEAVY.find((name) => !scripts.includes(name));
  if (missing !== undefined) {
    throw new Error(`${missing} is listed as a heavy check, but package.json has no such script.`);
  }
  const light = scripts
    .filter((name) => name.startsWith(PREFIX) && !HEAVY.includes(name))
    .map((name) => name.slice(PREFIX.length));
  return `/^${PREFIX}(${light.join("|")})$/`;
}

/** The names of the root package's scripts. */
function scriptNames(): string[] {
  const parsed: unknown = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) {
    throw new Error("package.json has no scripts.");
  }
  const { scripts } = parsed;
  if (typeof scripts !== "object" || scripts === null) {
    throw new Error("package.json has no scripts.");
  }
  return Object.keys(scripts);
}

if (import.meta.main) {
  const pattern = fastChecks(scriptNames());
  const { status } = spawnSync("pnpm", ["run", "--no-bail", ...process.argv.slice(2), pattern], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (status !== 0) {
    process.exitCode = 1;
  }
}
