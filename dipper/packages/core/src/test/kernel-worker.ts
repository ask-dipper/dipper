// One process of kernel/kernel.stack.test.ts, which kills it at any moment without warning. Its tasks
// write what they do to a table the test reads.
import { setTimeout as pause } from "node:timers/promises";
import { postgres } from "../db/postgres.ts";
import type { Sql } from "../db/sql.ts";
import { newBell } from "../kernel/bell.ts";
import { sqlWork } from "../kernel/sql.ts";
import type { Kernel, Task } from "../kernel/types.ts";
import { startWorker } from "../kernel/worker.ts";
import { taskFor } from "./kernel-tasks.ts";

const crashTasks = (sql: Sql): Task[] => {
  const keep = async (name: string, run: string): Promise<void> => {
    await sql.query("INSERT INTO made (name, run) VALUES ($1, $2)", [name, run]);
  };
  return [
    taskFor("command:read", async (_input, { id }) => {
      await pause(15);
      await keep("read", id);
      return { result: 1 };
    }),
    // Not safe to do twice: two rows here would be two emails.
    taskFor(
      "command:send",
      async (_input, { id }) => {
        await pause(10);
        await keep("send", id);
        await pause(10);
        return { result: 1 };
      },
      { changes: true },
    ),
    taskFor("function:both", async (_input, { runs }) =>
      Promise.resolve(
        runs.length === 2 && runs.every(({ state }) => state === "done" || state === "unknown")
          ? { result: runs.map(({ state }) => state) }
          : {
              wait: { runs: true },
              start: [
                { step: "read", task: "command:read", input: {} },
                { step: "read again", task: "command:read", input: {} },
              ],
            },
      ),
    ),
  ];
};

export function crashKernel(sql: Sql): Kernel {
  return {
    store: sqlWork(sql),
    tasks: new Map(crashTasks(sql).map((task) => [task.name, task])),
    person: async (name) => Promise.resolve({ name, admin: false, groups: [] }),
    now: () => new Date(),
    leaseMs: 1500,
    rules: async () => Promise.resolve(undefined),
    bell: newBell(),
  };
}

if (import.meta.main) {
  const report = (): void => undefined;
  const sql = postgres(process.argv[2] ?? "", report);
  startWorker(crashKernel(sql), { report, lanes: 3, everyMs: 30 });
}
