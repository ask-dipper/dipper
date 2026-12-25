// Runs one written workflow on one made-up week, says yes to every question, and prints what happened.
import { readFileSync, writeSync } from "node:fs";
import { folder } from "../kernel/db.ts";
import { answer, draft, kernel, publish, settle, start } from "../kernel/kernel.ts";
import { runOf, savePerson } from "../kernel/store.ts";
import type { Caller, Run } from "../kernel/types.ts";
import { firstPurchases } from "../connectors/shopify/first-purchases.ts";
import { all, twoWeeks } from "./world.ts";

const [file = "", when = "", people = "140"] = process.argv.slice(2);
const ME: Caller = { person: "me", via: "person" };
const at = new Date(when);
let now = at;
const db = folder();
const messages: string[] = [];
const send = twoWeeks(at, Number(people));
const k = await kernel(db, all(db, send, (title, body) => messages.push(`${title}\n${body}`)), { now: () => now });
await savePerson(db, { id: "me", name: "You", can: ["*"] });
const body: unknown = JSON.parse(readFileSync(file, "utf8"));
await publish(k, "workflow", "w", await draft(k, "me", { kind: "workflow", name: "w", body }));
const id = await start(k, ME, { task: "workflow.run", input: { name: "w", input: { at: at.toISOString() } } });
const asked: string[] = [];
for (let round = 0; round < 25; round += 1) {
  await settle(k);
  const waiting = (await db.query("SELECT * FROM run WHERE question IS NOT NULL AND state = 'waiting'")) as unknown as Run[];
  for (const { id: run, question } of waiting) {
    asked.push(question?.words ?? "");
    await answer(k, ME, run, { yes: true, seen: question?.seen ?? "" });
  }
  now = new Date(now.getTime() + 40_000);
}
const read = async (sql: string): Promise<Record<string, unknown>[]> => db.query(sql).catch(() => []);
const tables: Record<string, unknown> = {};
for (const { name } of await read("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'saved'")) {
  tables[String(name)] = await read(`SELECT * FROM saved.${String(name)}`);
}
const truth = async (end: Date): Promise<unknown> => {
  const done = await firstPurchases(send, async () => undefined).run({ at: end.toISOString() } as never, {} as never);
  return "result" in done ? done.result : undefined;
};
const run = await runOf(db, id);
const facts = Buffer.from(JSON.stringify({
  state: run?.state, error: run?.error, asked, messages, tables,
  klaviyo: await read("SELECT path, body FROM klaviyo_outbox"),
  week: await truth(at), before: await truth(new Date(at.getTime() - 7 * 86_400_000)),
}));
for (let sent = 0; sent < facts.length; ) sent += writeSync(1, facts, sent);
process.exit(0);
