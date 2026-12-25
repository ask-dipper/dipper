// One process of the crash test. It is killed at any moment, without warning.
import { server } from "../kernel/db.ts";
import { kernel, work } from "../kernel/kernel.ts";
import { rules } from "../layers/rules.ts";
import { workflow } from "../layers/workflow.ts";
import { task } from "./kit.ts";

const db = server(process.env["DATABASE_URL"] ?? "");
const nap = async (ms: number): Promise<void> => new Promise((go) => setTimeout(go, ms));
const log = async (name: string, id: string): Promise<void> => {
  await db.query("INSERT INTO done (name, run) VALUES ($1, $2)", [name, id]);
};
export const tasks = [
  workflow,
  task("read", async (input, { id }) => { await nap(20); await log("read", id); return { result: input }; }),
  // Not safe to do twice: two rows here would be two emails.
  task("send", async (_input, { id }) => { await nap(15); await log("send", id); await nap(15); return { result: 1 }; }, { changes: true, ask: () => undefined }),
  task("put", async (_input, { id }) => {
    await nap(15);
    await db.query("INSERT INTO kept VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    return { result: 1 };
  }, { changes: true, safeAgain: true, ask: () => undefined }),
];
/** $400 each, for one order. Not safe twice. */
export const pay = task("pay", async ({ order }: { order: string }) => { await log("pay", order); await nap(20); return { result: 1 }; }, {
  changes: true, ask: () => undefined, once: ({ order }: { order: string }) => order, facts: () => ({ cost: 400 }),
});
if (import.meta.main) {
  const k = await kernel(db, [...tasks, pay], { leaseMs: 1500, rules });
  await work(k, { signal: new AbortController().signal, lanes: 3, everyMs: 30, onError: () => undefined });
}
