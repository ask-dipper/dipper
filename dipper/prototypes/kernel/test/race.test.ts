// Four processes race for one limit, and are killed as they do. Needs DATABASE_URL, and makes its own database there.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { server } from "../kernel/db.ts";
import { draft, kernel, publish, start } from "../kernel/kernel.ts";
import { savePerson } from "../kernel/store.ts";
import type { Rules } from "../layers/rules.ts";
import { ANA } from "./kit.ts";
import { pay, tasks } from "./worker.ts";

const url = process.env["DATABASE_URL"];

test("a limit holds, and an order goes once, however many processes try at the same time", { skip: url === undefined, timeout: 60_000 }, async () => {
  const main = server(url ?? "");
  const own = new URL(url ?? "");
  own.pathname = `/race_${String(process.pid)}`;
  await main.query(`CREATE DATABASE race_${String(process.pid)}`);
  const db = server(own.href);
  const k = await kernel(db, [...tasks, pay]);
  await savePerson(db, { id: "ana", name: "Ana", can: ["*"] });
  await db.query("CREATE TABLE done (name text, run text)");
  const body: Rules = { rules: [{ when: [{ fact: "cost", days: 7, max: 5000 }], then: "go" }], otherwise: "never" };
  await publish(k, "rules", "pay", await draft(k, "ana", { kind: "rules", name: "pay", body }));
  // 40 orders, each asked for twice. Twelve at $400 fit under $5,000.
  for (let index = 0; index < 80; index += 1) await start(k, ANA, { task: "pay", input: { order: `o${String(index % 40)}` } });
  const launch = (): ChildProcess => spawn(process.execPath, [new URL("worker.ts", import.meta.url).pathname], { stdio: "ignore", env: { ...process.env, DATABASE_URL: own.href } });
  const workers = Array.from({ length: 4 }, launch);
  const count = async (sql: string): Promise<number> => Number((await db.query(`SELECT count(*) AS n ${sql}`))[0]?.["n"]);
  const until = Date.now() + 40_000;
  for (let round = 0; Date.now() < until && (await count("FROM run WHERE ended IS NULL")) > 0; round += 1) {
    await new Promise((go) => setTimeout(go, 450));
    if (round < 8) {
      workers[round % 4]?.kill("SIGKILL");
      workers[round % 4] = launch();
    }
  }
  workers.forEach((worker) => worker.kill("SIGKILL"));
  const [paid, orders] = [await count("FROM done"), Number((await db.query("SELECT count(DISTINCT run) AS n FROM done"))[0]?.["n"])];
  const [open, counted] = [await count("FROM run WHERE ended IS NULL"), await count("FROM run WHERE state IN ('done', 'unknown')")];
  console.log(`# ${String(paid)} paid, ${String(await count("FROM run WHERE state = 'unknown'"))} unsure, of 80 tries`);
  await db.close();
  await main.query(`DROP DATABASE race_${String(process.pid)} WITH (FORCE)`);
  await main.close();
  assert.deepEqual({ open, counted, twice: paid - orders }, { open: 0, counted: 12, twice: 0 });
  assert.ok(paid <= 12);
});
