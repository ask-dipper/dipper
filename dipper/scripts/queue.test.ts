import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, it } from "bun:test";
import { tempFolder } from "./test/temp-folder.ts";

const QUEUE = resolve(import.meta.dirname, "queue.sh");
const COMMAND = ["sh", "-c", 'printf "finished\\n"; exit 7'];

async function isolatedQueue(dir: string, seconds: number): Promise<string> {
  const queue = join(dir, "queue.sh");
  // Use an isolated lock so this can run inside the task that already holds the machine lock.
  // A short timer keeps the regression bounded if the timer survives the command.
  const text = await readFile(QUEUE, "utf8");
  if (!text.includes("lock=/tmp/heavy-checks.lock") || !text.includes("limit_seconds=1800")) {
    throw new Error("The fixture needs to isolate the queue's lock and timer.");
  }
  await writeFile(
    queue,
    text
      .replace("lock=/tmp/heavy-checks.lock", 'lock="$DIPPER_TEST_QUEUE_LOCK"')
      .replace("limit_seconds=1800", `limit_seconds=${String(seconds)}`),
    { mode: 0o755 },
  );
  return queue;
}

async function runQueue() {
  if (process.platform !== "linux") {
    // The nested invocation applies on macOS without Linux job control.
    return spawnSync("sh", [QUEUE, ...COMMAND], {
      env: { HEAVY_CHECKS_QUEUED: "1" },
      encoding: "utf8",
    });
  }
  const dir = await tempFolder();
  const queue = await isolatedQueue(dir, 3);
  return spawnSync("sh", [queue, ...COMMAND], {
    env: { DIPPER_TEST_QUEUE_LOCK: join(dir, "heavy-checks.lock") },
    encoding: "utf8",
    timeout: 10_000,
  });
}

it("passes through the command status and clears the timer without a terminal", async () => {
  const result = await runQueue();
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(7);
  expect(result.stdout).toBe("finished\n");
  expect(result.stderr).toBe("");
}, 15_000);

it("ends a command's child when time runs out, and lets a slow cleanup finish", async () => {
  const dir = await tempFolder();
  const queue = await isolatedQueue(dir, 1);
  // A shell runs its trap only once its foreground child has ended.
  const command = `trap 'sleep 6; echo cleaned' EXIT; trap 'exit 143' TERM; sleep 30`;
  const result = spawnSync("sh", [queue, "sh", "-c", command], {
    env: { DIPPER_TEST_QUEUE_LOCK: join(dir, "lock"), PATH: "/usr/bin:/bin" },
    encoding: "utf8",
    timeout: 20_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(143);
  expect(result.stdout).toBe("cleaned\n");
}, 25_000);

it("cancels a stuck stack build before the queue kills the cleanup supervisor", async () => {
  const dir = await tempFolder();
  await isolatedQueue(dir, 10);
  const stub = async (name: string, body: string) =>
    writeFile(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  await stub("node", "echo services");
  await stub("uv", "exit 0");
  await stub(
    "docker",
    `
      case " $* " in
        " build "*) trap '' TERM; echo $$ > "$TMPDIR/build"; exec sleep 8 ;;
        *" down "*)
          sleep 0.2
          if ! kill -0 "$(head -1 "$TMPDIR/build")" 2>/dev/null; then
            echo done > "$TMPDIR/cleanup"
          fi ;;
        *" image inspect "*) exit 1 ;;
      esac`,
  );
  const result = spawnSync(
    "bash",
    [
      "-c",
      `
      "$TMPDIR/queue.sh" bash stack/test.sh --group mixed &
      job=$!
      for _ in {1..100}; do
        if [[ -s $TMPDIR/build ]]; then break; fi
        sleep 0.03
      done
      kill -TERM "$job"
      wait "$job"`,
    ],
    {
      env: {
        TMPDIR: dir,
        PATH: `${dir}:/usr/bin:/bin`,
        DIPPER_TEST_QUEUE_LOCK: join(dir, "lock"),
      },
      timeout: 12_000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(143);
  expect(await readFile(join(dir, "cleanup"), "utf8")).toBe("done\n");
}, 15_000);
