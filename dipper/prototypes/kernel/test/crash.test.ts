// Four processes on one real Postgres, killed again and again. Needs DATABASE_URL, an empty database.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { server } from "../kernel/db.ts";
import { draft, kernel, publish, start } from "../kernel/kernel.ts";
import { savePerson } from "../kernel/store.ts";
import { ANA } from "./kit.ts";
import { tasks } from "./worker.ts";

const url = process.env["DATABASE_URL"];
const WORKFLOWS = 60;
const KILLS = 25;

test("nothing is lost and nothing is sent twice when processes are killed", { skip: url === undefined, timeout: 90_000 }, async () => {
  const db = server(url ?? "");
  const k = await kernel(db, tasks);
  await savePerson(db, { id: "ana", name: "Ana", can: ["*"] });
  await db.query("CREATE TABLE done (name text, run text)");
  await db.query("CREATE TABLE kept (run text PRIMARY KEY)");
  const steps = ["read", "send", "put", "read", "send"].map((task, index) => ({ id: `s${String(index)}`, task, input: { index } }));
  await publish(k, "workflow", "w", await draft(k, "ana", { kind: "workflow", name: "w", body: { title: "W", steps } }));
  for (let index = 0; index < WORKFLOWS; index += 1) await start(k, ANA, { task: "workflow.run", input: { name: "w", input: {} } });

  const launch = (): ChildProcess => spawn(process.execPath, [new URL("worker.ts", import.meta.url).pathname], { stdio: "ignore" });
  const workers = Array.from({ length: 4 }, launch);
  let killed = 0;
  const count = async (sql: string): Promise<number> => Number((await db.query(`SELECT count(*) AS n ${sql}`))[0]?.["n"]);
  const until = Date.now() + 75_000;
  while (Date.now() < until && (await count("FROM run WHERE parent IS NULL AND ended IS NULL")) > 0) {
    await new Promise((go) => setTimeout(go, 350));
    if (killed < KILLS) {
      workers[killed % 4]?.kill("SIGKILL");
      workers[killed % 4] = launch();
      killed += 1;
    }
  }
  workers.forEach((worker) => worker.kill("SIGKILL"));

  const open = await count("FROM run WHERE ended IS NULL");
  const twice = await count("FROM (SELECT run FROM done WHERE name = 'send' GROUP BY run HAVING count(*) > 1) again");
  const unsent = await count("FROM run WHERE task = 'send' AND state = 'done' AND NOT EXISTS (SELECT 1 FROM done WHERE run = run.id AND name = 'send')");
  const unput = await count("FROM run WHERE task = 'put' AND state <> 'done'");
  const [done, unsure] = [await count("FROM run WHERE parent IS NULL AND state = 'done'"), await count("FROM run WHERE task = 'send' AND state = 'unknown'")];
  console.log(`# ${String(killed)} kills: ${String(done)} workflows done, ${String(unsure)} stopped to say a send may or may not have happened`);
  await db.close();
  assert.deepEqual({ open, twice, unsent, unput, all: done + unsure }, { open: 0, twice: 0, unsent: 0, unput: 0, all: WORKFLOWS });
});
