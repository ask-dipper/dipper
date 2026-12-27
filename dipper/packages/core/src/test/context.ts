// The context a command runs in, for tests. A test names the person, the Cube, and the repo, and
// may change the rest: New York time, weeks from Monday, the CLI, and Nov 18, 2026, 9 a.m. there.
import { memoryAudit } from "../usage/audit.ts";
import type { Context } from "../command.ts";

type Parts = Pick<Context, "person" | "cube" | "repoDir"> & Partial<Context>;

export function testContext(parts: Parts): Context {
  return {
    audit: memoryAudit(),
    timezone: "America/New_York",
    weekStart: "monday",
    surface: { name: "cli", via: "process", scope: "write" },
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    ...parts,
  };
}
