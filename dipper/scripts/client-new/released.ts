// Runs the pinned release's own client generator from a separate checkout.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../checks/files.ts";

export async function generateAtRelease(
  repoDir: string,
  revision: string,
  args: readonly string[],
): Promise<number> {
  const checkout = await mkdtemp(join(tmpdir(), "dipper-client-release-"));
  try {
    git(["-C", repoDir, "worktree", "add", "--quiet", "--detach", checkout, revision]);
  } catch (error) {
    await rmdir(checkout);
    throw error;
  }

  try {
    const cwd = join(checkout, "dipper");
    execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd, stdio: "inherit" });
    const run = spawnSync("pnpm", ["run", "client:new", ...args], {
      cwd,
      stdio: "inherit",
    });
    if (run.error !== undefined) {
      throw run.error;
    }
    return run.status ?? 1;
  } finally {
    git(["-C", repoDir, "worktree", "remove", checkout]);
  }
}
