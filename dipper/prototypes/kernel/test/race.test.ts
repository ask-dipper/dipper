// Four processes race for one limit, and are killed as they do. Needs DATABASE_URL, and makes its own database there.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { server, type Db } from "../kernel/db.ts";
import { draft, kernel, publish, start, type Kernel } from "../kernel/kernel.ts";
import { savePerson } from "../kernel/store.ts";
import type { Rules } from "../layers/rules.ts";
import { ANA } from "./kit.ts";
import { pay, shift, tasks } from "./worker.ts";

const url = process.env["DATABASE_URL"];

/** Runs work in its own database until all of it has ended, killing a process twice a second for a while. */
async function race(name: string, prepare: (k: Kernel) => Promise<void>, look: (db: Db) => Promise<void>): Promise<void> {
  const main = server(url ?? "");
  const own = new URL(url ?? "");
  own.pathname = `/${name}`;
  await main.query(`CREATE DATABASE ${name}`);
  const db = server(own.href);
  const k = await kernel(db, [...tasks, pay, shift]);
  await savePerson(db, { id: "ana", name: "Ana", can: ["*"] });
  await prepare(k);
  const launch = (): ChildProcess => spawn(process.execPath, [new URL("worker.ts", import.meta.url).pathname], { stdio: "ignore", env: { ...process.env, DATABASE_URL: own.href } });
  const workers = Array.from({ length: 4 }, launch);
  const until = Date.now() + 40_000;
  for (let round = 0; Date.now() < until && (await count(db, "FROM run WHERE ended IS NULL")) > 0; round += 1) {
    await new Promise((go) => setTimeout(go, 450));
    if (round < 8) {
      workers[round % 4]?.kill("SIGKILL");
      workers[round % 4] = launch();
    }
  }
  workers.forEach((worker) => worker.kill("SIGKILL"));
  try {
    assert.equal(await count(db, "FROM run WHERE ended IS NULL"), 0);
    await look(db);
  } finally {
    await db.close();
    await main.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await main.close();
  }
}
const count = async (db: Db, sql: string): Promise<number> => Number((await db.query(`SELECT count(*) AS n ${sql}`))[0]?.["n"]);
const options = { skip: url === undefined, timeout: 60_000 };

test("a limit holds, and an order goes once, however many processes try at the same time", options, async () => {
  await race("race_limit", async (k) => {
    await k.db.query("CREATE TABLE done (name text, run text)");
    const body: Rules = { rules: [{ when: [{ fact: "cost", days: 7, max: 5000 }], then: "go" }], otherwise: "never" };
    await publish(k, "rules", "pay", await draft(k, "ana", { kind: "rules", name: "pay", body }));
    // 40 orders, each asked for twice. Twelve at $400 fit under $5,000.
    for (let index = 0; index < 80; index += 1) await start(k, ANA, { task: "pay", input: { order: `o${String(index % 40)}` } });
  }, async (db) => {
    const [paid, orders] = [await count(db, "FROM done"), await count(db, "FROM (SELECT DISTINCT run FROM done) AS each")];
    console.log(`# ${String(paid)} paid, ${String(await count(db, "FROM run WHERE state = 'unknown'"))} unsure, of 80 tries`);
    assert.deepEqual([await count(db, "FROM run WHERE state IN ('done', 'unknown')"), paid - orders], [12, 0]);
    assert.ok(paid <= 12);
  });
});

test("two changes to the same thing never overlap, and none is lost", options, async () => {
  await race("race_shift", async (k) => {
    await k.db.query("CREATE TABLE shift (id serial, run text, things text[], began timestamptz, ended timestamptz)");
    for (let index = 0; index < 60; index += 1) {
      const on = [`t${String(index % 4)}`, `t${String((index + 1 + (index % 3)) % 4)}`];
      await start(k, ANA, { task: "shift", input: { on: index % 2 === 0 ? on : on.reverse() } });
    }
  }, async (db) => {
    const cut = await count(db, "FROM shift WHERE ended IS NULL");
    const overlaps = await count(db, "FROM shift a JOIN shift b ON a.id < b.id AND a.things && b.things AND a.began < b.ended AND b.began < a.ended");
    console.log(`# ${String(await count(db, "FROM shift"))} shifts, ${String(cut)} cut off, ${String(overlaps)} overlaps`);
    assert.deepEqual([await count(db, "FROM run WHERE state = 'done'"), overlaps], [60, 0]);
  });
});
