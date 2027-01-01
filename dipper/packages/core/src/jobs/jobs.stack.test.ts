// Jobs on Postgres: the same cases as in memory, what the log refuses, and four processes that share
// the work while a test kills them.
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { beforeAll, beforeEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { ANA, JOB_CASES } from "../test/job-cases.ts";
import { crashJobs, READS, SENDS } from "../test/job-worker.ts";
import { start } from "./run.ts";
import { sqlJobs } from "./sql.ts";

const DATABASE = "dipper_jobs_test";
const databases = testDatabases(DATABASE);
const url = databases.urlOf(DATABASE);
const sql = databases.connect(DATABASE);

beforeAll(async () => {
  await (await postgresStores(url, fail, { makeTables: true })).close();
  await sql.query("CREATE TABLE made (name text, run text)");
});
beforeEach(async () => {
  await sql.query("TRUNCATE job, action_log, made");
});

it.each(Object.entries(JOB_CASES))("%s", async (_shows, play) => {
  expect.hasAssertions();
  await play(sqlJobs(sql));
});

it("never changes or deletes a line of the log, but clears its words", async () => {
  await start(crashJobs(sql), ANA, { kind: READS, input: {}, because: "Standing permission" });
  for (const change of [
    "DELETE FROM action_log",
    "UPDATE action_log SET what = 'done', shown = NULL, target = NULL, error = NULL",
    "UPDATE action_log SET shown = 'other'",
    "UPDATE action_log SET shown = NULL, target = NULL, error = NULL, because = NULL",
  ]) {
    expect((await rejectionOf(sql.query(change))).message).toMatch(/never changed/);
  }
  await sql.query("UPDATE action_log SET shown = NULL, target = NULL, error = NULL");
});

const count = async (from: string): Promise<number> => {
  const { rows } = await sql.query(`SELECT count(*)::int AS n FROM ${from}`);
  const [row] = rows;
  return typeof row === "object" && row !== null && "n" in row ? Number(row.n) : -1;
};

const launch = (): ChildProcess =>
  spawn(process.execPath, [new URL("../test/job-worker.ts", import.meta.url).pathname, url], {
    stdio: "ignore",
  });

it("loses nothing and sends nothing twice while its processes are killed", async () => {
  const k = crashJobs(sql);
  for (let i = 0; i < 80; i += 1) {
    await start(k, ANA, { kind: SENDS, input: { i } });
    await start(k, ANA, { kind: READS, input: { i } });
  }
  const workers = Array.from({ length: 4 }, launch);
  const until = Date.now() + 60_000;
  for (
    let round = 0;
    Date.now() < until && (await count("job WHERE ended IS NULL")) > 0;
    round += 1
  ) {
    await pause(400);
    if (round < 10) {
      workers[round % 4]?.kill("SIGKILL");
      workers[round % 4] = launch();
    }
  }
  for (const worker of workers) {
    worker.kill("SIGKILL");
  }
  const twice = "SELECT run FROM made WHERE name = 'send' GROUP BY run HAVING count(*) > 1";
  const made = "SELECT 1 FROM made WHERE made.run = job.id";
  expect({
    open: await count("job WHERE ended IS NULL"),
    twice: await count(`(${twice}) AS again`),
    lost: await count(`job WHERE status = 'done' AND NOT EXISTS (${made})`),
    sent: await count(`job WHERE kind = '${SENDS}' AND status IN ('done', 'unknown')`),
    read: await count(`job WHERE kind = '${READS}' AND status = 'done'`),
  }).toEqual({ open: 0, twice: 0, lost: 0, sent: 80, read: 80 });
}, 90_000);
