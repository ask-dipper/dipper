// Three hundred customers at once, three processes, killed as they work. Needs DATABASE_URL, and makes its own database there.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { arrived, KIM, world } from "../business/support/world.ts";
import { server } from "../kernel/db.ts";
import { answer, questions, stop } from "../kernel/kernel.ts";

const url = process.env["DATABASE_URL"];
const PEOPLE = 300;
const nap = async (ms: number): Promise<void> => new Promise((go) => setTimeout(go, ms));

test("every customer gets one answer, and no limit is passed", { skip: url === undefined, timeout: 80_000 }, async () => {
  const main = server(url ?? "");
  const own = new URL(url ?? "");
  own.pathname = "/volume";
  await main.query("CREATE DATABASE volume");
  const db = server(own.href);
  await db.query("CREATE TABLE trouble (what text)");
  const k = await world(db);
  const count = async (sql: string): Promise<number> => Number((await db.query(`SELECT count(*) AS n ${sql}`))[0]?.["n"]);
  const name = (index: number): string => `c${String(index)}`;
  for (let index = 0; index < PEOPLE; index += 1) await k.orders.add(`o${String(index)}`, `${name(index)}@example.com`, [{ sku: "THROW", title: "Throw", price: 48 }]);
  const launch = (): ChildProcess => spawn(process.execPath, [new URL("support-worker.ts", import.meta.url).pathname], { stdio: "ignore", env: { ...process.env, DATABASE_URL: own.href } });
  const workers = Array.from({ length: 3 }, launch);
  const began = Date.now();
  // Each message is told twice. One in five changes their mind a moment later.
  const writing = (async () => {
    for (let index = 0; index < PEOPLE; index += 1) await k.write(name(index), `${name(index)}@example.com`, "It arrived torn.", 2);
    for (let index = 0; index < PEOPLE; index += 5) await k.write(name(index), `${name(index)}@example.com`, "Never mind!", 2);
  })();
  const killing = (async () => {
    for (let round = 0; round < 9; round += 1) { await nap(600); workers[round % 3]?.kill("SIGKILL"); workers[round % 3] = launch(); }
  })();
  // Kim says yes to all of it, as it comes in.
  const last = "(SELECT DISTINCT ON (desk) desk, by, text FROM desk_message ORDER BY desk, desk_message.id DESC) m WHERE by = 'us' AND text NOT LIKE '%checking%'";
  while (Date.now() - began < 65_000 && (await count(`FROM ${last}`)) < PEOPLE) {
    for (const run of await questions(k, "kim")) await answer(k, KIM, run.id, { yes: true, seen: run.question?.seen ?? "" }).catch(() => undefined);
    await nap(200);
  }
  const seconds = (Date.now() - began) / 1000;
  await Promise.all([writing, killing]);
  await nap(1500);
  // Stopping work while parts of it end must never jam the database.
  for (let index = 0; index < 60; index += 1) await k.desk.write(`s${String(index)}`, "x@example.com", "It arrived torn.");
  await Promise.all(Array.from({ length: 60 }, async (_, index) => { const id = await arrived(k, `s${String(index)}`); await nap(50 + index * 7); await stop(k, KIM, id); }));
  workers.forEach((worker) => worker.kill("SIGKILL"));
  const answered = await count(`FROM ${last}`);
  const twice = await count("FROM (SELECT shop_order FROM shop_refund GROUP BY 1 HAVING count(*) > 1) again");
  const doubled = await count("FROM (SELECT by, by || text AS now, lag(by || text) OVER (PARTITION BY desk ORDER BY id) AS before FROM desk_message) m WHERE by = 'us' AND before = now");
  const [alone] = await db.query("SELECT coalesce(sum((facts->>'amount')::numeric), 0)::float8 AS sum FROM run WHERE task = 'refund.give' AND state = 'done' AND agreed IS NULL");
  const [steps, jams, unsure] = [await count("FROM run"), await count("FROM trouble") + (await count("FROM run WHERE error ILIKE '%deadlock%'")), await count("FROM run WHERE state = 'unknown' AND error <> 'You stopped it.'")];
  console.log(`# ${String(answered)} of ${String(PEOPLE)} answered in ${seconds.toFixed(0)}s, ${String(steps)} runs, $${String(alone?.["sum"])} without a person, ${String(jams)} jams`);
  const trouble = await db.query("SELECT DISTINCT what FROM trouble LIMIT 5");
  await db.close();
  await main.query("DROP DATABASE volume WITH (FORCE)");
  await main.close();
  assert.deepEqual({ answered, twice, doubled, jams, unsure, trouble }, { answered: PEOPLE, twice: 0, doubled: 0, jams: 0, unsure: 0, trouble: [] });
  assert.ok(Number(alone?.["sum"]) <= 300);
});
