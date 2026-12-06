import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const linuxTools =
  process.platform === "linux" &&
  spawnSync("sh", ["-c", "command -v dash && command -v setsid && command -v flock"]).status === 0;

it.skipIf(!linuxTools)(
  "ends a dash queue and its timer without a terminal",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-queue-"));
    try {
      const queue = join(dir, "queue.sh");
      // Use an isolated lock so this can run inside the task that already holds the machine lock.
      // A short timer keeps the regression bounded if the timer survives the command.
      const text = await readFile(resolve(import.meta.dirname, "queue.sh"), "utf8");
      expect(text).toContain("lock=/tmp/heavy-checks.lock");
      expect(text).toContain("limit_seconds=1800");
      await writeFile(
        queue,
        text
          .replace("lock=/tmp/heavy-checks.lock", 'lock="$DIPPER_TEST_QUEUE_LOCK"')
          .replace("limit_seconds=1800", "limit_seconds=3"),
        { mode: 0o755 },
      );
      const result = spawnSync("dash", [queue, "dash", "-c", 'printf "finished\\n"; exit 7'], {
        env: { DIPPER_TEST_QUEUE_LOCK: join(dir, "heavy-checks.lock") },
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(7);
      expect(result.stdout).toBe("finished\n");
      expect(result.stderr).toBe("");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  15_000,
);
