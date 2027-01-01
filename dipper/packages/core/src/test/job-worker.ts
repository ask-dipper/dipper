// One process of jobs/jobs.stack.test.ts, which kills it at any moment without warning. Its jobs
// write what they do to a table the test reads.
import { setTimeout as pause } from "node:timers/promises";
import { postgres } from "../db/postgres.ts";
import type { Sql } from "../db/sql.ts";
import type { Jobs, JobWork } from "../jobs/run.ts";
import { sqlJobs } from "../jobs/sql.ts";
import { startWorker } from "../jobs/worker.ts";

export const READS = "command:routine.check";
export const SENDS = "command:routine.task";

export function crashJobs(sql: Sql): Jobs {
  const keep = async (name: string, run: string): Promise<void> => {
    await sql.query("INSERT INTO made (name, run) VALUES ($1, $2)", [name, run]);
  };
  const works: JobWork[] = [
    {
      kind: READS,
      run: async (_input, { id }) => {
        await pause(15);
        await keep("read", id);
        return { result: 1 };
      },
    },
    // Not safe to do twice: two rows here would be two emails.
    {
      kind: SENDS,
      run: async (_input, { id, change }) => {
        await change();
        await pause(10);
        await keep("send", id);
        await pause(10);
        return { result: 1 };
      },
    },
  ];
  return {
    store: sqlJobs(sql),
    works: new Map(works.map((work) => [work.kind, work])),
    listed: async () => Promise.resolve(true),
    now: () => new Date(),
    leaseMs: 1500,
  };
}

if (import.meta.main) {
  const report = (): void => undefined;
  const sql = postgres(process.argv[2] ?? "", report);
  startWorker(crashJobs(sql), { report, lanes: 3, everyMs: 30 });
}
