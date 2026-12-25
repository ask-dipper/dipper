// Dipper kernel prototype: the Monday customer groups, from the command line. See README.md.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { folder, server } from "./kernel/db.ts";
import { answer, draft, kernel, publish, retry, settle, start, stop, work, type Kernel } from "./kernel/kernel.ts";
import { childrenOf, runOf, savePerson } from "./kernel/store.ts";
import { Refused, type Caller, type Run } from "./kernel/types.ts";
import { everyMonday, newCustomerGroups, own } from "./flow.ts";
import { routine } from "./layers/routine.ts";
import { problemsIn, workflow } from "./layers/workflow.ts";
import { mockKlaviyo } from "./connectors/klaviyo/mock.ts";
import { segments } from "./connectors/klaviyo/segments.ts";
import { shopify, type Shopify } from "./connectors/shopify/client.ts";
import { fakeShopify } from "./connectors/shopify/fake.ts";
import { firstPurchases } from "./connectors/shopify/first-purchases.ts";
import { label, model, pretend } from "./tasks/label.ts";
import { message } from "./tasks/message.ts";
import { python } from "./tasks/python.ts";
import { join, save } from "./tasks/rows.ts";

const HELP = `node main.ts <command>

  try                 The whole thing with a made-up store: two Mondays, asking you nothing. In memory
  run                 Do the task now, for the last seven full days
  start               Keep going, and do it every Monday at 9:00
  list                What ran and what needs you
  show <run>          One run, step by step
  yes <run> [--always]   Say yes to its question. --always also covers later Mondays
  no <run>            Say no
  retry <run>         Carry on from what failed
  stop <run>          Stop it
  rows                Count the saved customers by week and group

  --shopify <file>    Use a real store. A JSON file with shop_domain and access_token
  --model <name>      Use a real AI model, such as provider/model, with its key in that provider's setting
  --timezone <zone>   For Monday 9:00. This computer's own when left out
  --data <folder>     Where to keep everything. A Postgres in DATABASE_URL is used instead when it is set.
                      Left out, it is data/made-up, or data/store with --shopify

  Give yes, no and retry the same --shopify and --model, since they carry the work on.`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    shopify: { type: "string" }, model: { type: "string" }, data: { type: "string" },
    timezone: { type: "string" }, always: { type: "boolean", default: false },
  },
});
const [command = "help", target = ""] = positionals;
const say = (...lines: string[]): void => console.log(lines.join("\n"));
const ME: Caller = { person: "me", via: "person" };

/** The store's address and key, from a file only this process reads. Nothing prints them. */
function store(path: string): Shopify {
  let read: unknown;
  try {
    read = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Refused(`${path} can't be read as JSON.`); // The parser's own words could quote the key.
  }
  const { shop_domain: domain, access_token: key } = read as Record<string, unknown>;
  if (typeof domain !== "string" || typeof key !== "string") {
    throw new Refused("The Shopify file needs shop_domain and access_token.");
  }
  return shopify({ domain, key });
}

/** A folder database is for one process. Two at once would ruin it. */
function claimFolder(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const lock = `${path}/dipper.lock`;
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    const other = Number(readFileSync(lock, "utf8"));
    if (alive(other)) {
      throw new Refused("Another command is using this folder. Stop it first with Ctrl+C. It carries on where it was when you start it again.");
    }
    writeFileSync(lock, String(process.pid));
  }
  process.once("exit", () => rmSync(lock, { force: true }));
}
function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function open(memory: boolean, now: () => Date): Promise<Kernel> {
  const path = flags.data ?? new URL(flags.shopify === undefined ? "data/made-up" : "data/store", import.meta.url).pathname;
  const url = process.env["DATABASE_URL"];
  if (!memory && url === undefined) claimFolder(path);
  const db = memory ? folder() : url === undefined ? folder(`${path}/db`) : server(url);
  const send = flags.shopify === undefined ? fakeShopify(now) : store(flags.shopify);
  const k = await kernel(
    db,
    [
      workflow, routine, python, join, ...own, firstPurchases(send), save(db), segments(mockKlaviyo(db)),
      label(flags.model === undefined ? pretend : model(flags.model)),
      message(db, (title, body) => say("", `── ${title} ──`, body)),
    ],
    { now },
  );
  await savePerson(db, { id: ME.person, name: "You", can: ["*"] });
  const problems = problemsIn(newCustomerGroups, k.tasks);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  await keep(k, "workflow", "new-customer-groups", newCustomerGroups);
  await keep(k, "routine", "new-customer-groups", everyMonday(flags.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone));
  return k;
}

/** Publishes a new version only when what is in the code has changed. */
async function keep(k: Kernel, kind: string, name: string, body: unknown): Promise<void> {
  const [same] = await k.db.query("SELECT 1 FROM thing WHERE kind = $1 AND name = $2 AND published AND body = $3::jsonb", [
    kind, name, JSON.stringify(body),
  ]);
  if (same === undefined) await publish(k, kind, name, await draft(k, ME.person, { kind, name, body }));
}

const ORIGIN = "routine:new-customer-groups";
const begin = async (k: Kernel): Promise<string> =>
  start(k, ME, { task: "workflow.run", input: { name: "new-customer-groups", input: { at: k.now().toISOString() } }, origin: ORIGIN });
const routineRun = async (k: Kernel): Promise<string> =>
  start(k, ME, { id: "routine new-customer-groups", task: "routine.run", input: { name: "new-customer-groups" }, origin: ORIGIN });

const waiting = async (k: Kernel): Promise<Run[]> =>
  (await k.db.query("SELECT * FROM run WHERE question IS NOT NULL AND state = 'waiting' ORDER BY created")) as unknown as Run[];
/** Runs are named by the start of their id, as git names commits. */
async function find(k: Kernel, start: string): Promise<Run> {
  const rows = await k.db.query("SELECT id FROM run WHERE left(id, length($1)) = $1 LIMIT 2", [start]);
  const run = rows.length === 1 && start !== "" ? await runOf(k.db, String(rows[0]?.["id"])) : undefined;
  if (run === undefined) throw new Refused(rows.length > 1 ? `More than one run starts with ${start}.` : "There is no such run.");
  return run;
}

async function questions(k: Kernel): Promise<void> {
  const same = (["shopify", "model", "data"] as const).flatMap((name) => (flags[name] === undefined ? [] : [` --${name} ${flags[name]}`])).join("");
  for (const { id, question } of await waiting(k)) {
    say("", `Needs you: ${question?.words ?? ""}`, `  node main.ts yes ${id.slice(0, 8)}${same}`, `  node main.ts no ${id.slice(0, 8)}${same}`);
  }
}

/** Works until every run is done or waits for a person, the clock aside. */
async function untilQuiet(k: Kernel): Promise<void> {
  for (;;) {
    await settle(k);
    const [soon] = await k.db.query(
      "SELECT min(due) AS due FROM run WHERE state IN ('ready', 'waiting') AND question IS NULL AND due < $1", [new Date(k.now().getTime() + 600_000)],
    );
    if (soon?.["due"] == null) return;
    await new Promise((go) => setTimeout(go, Math.max(50, (soon["due"] as Date).getTime() - k.now().getTime())));
  }
}

async function showRun(k: Kernel, run: Run, depth = 0): Promise<void> {
  const took = run.ended === null ? "" : ` ${((run.ended.getTime() - run.created.getTime()) / 1000).toFixed(1)}s`;
  say(`${"  ".repeat(depth)}${run.state.padEnd(8)} ${run.step ?? run.id.slice(0, 8)}  ${run.task}${took}${run.error === null ? "" : `  ${run.error}`}`);
  for (const { id } of await childrenOf(k.db, run.id)) {
    const child = await runOf(k.db, id);
    if (child !== undefined) await showRun(k, child, depth + 1);
  }
}

async function rows(k: Kernel): Promise<void> {
  const found = await k.db.query(
    `SELECT left(week, 10) AS week, label, count(*)::int AS people, count(email)::int AS with_email, round(sum(revenue)::numeric, 2)::float8 AS revenue
     FROM saved.new_customer_groups GROUP BY 1, 2 ORDER BY 1, 5 DESC`,
  );
  console.table(found);
}

/** Two Mondays with a made-up store. A clock that jumps stands in for the week between. */
async function tryIt(): Promise<void> {
  let now = new Date("2026-03-02T13:59:00Z"); // A minute before 9:00 on a Monday in New York.
  flags.timezone ??= "America/New_York";
  const k = await open(true, () => now);
  const routineId = await routineRun(k);
  for (const [week, at] of [["first", "2026-03-02T14:00:01Z"], ["second", "2026-03-09T13:00:01Z"]] as const) {
    await settle(k);
    now = new Date(at);
    say("", `═══ The ${week} Monday, 9:00 ═══`);
    for (let round = 0; round < 20; round += 1) {
      await settle(k);
      for (const { id, question } of await waiting(k)) {
        say("", question?.words ?? "", "→ You say: yes, and always for this routine");
        await answer(k, ME, id, { yes: true, seen: question?.seen ?? "", always: true });
      }
      now = new Date(now.getTime() + 3000);
    }
    if (week === "second") say("", "(Nothing was asked the second time.)");
  }
  say("", "═══ What the kernel remembers ═══");
  const run = await runOf(k.db, routineId);
  if (run !== undefined) await showRun(k, run);
  say("", "═══ The saved table ═══");
  await rows(k);
  await k.db.close();
}

async function keepGoing(k: Kernel): Promise<void> {
  await routineRun(k);
  await settle(k);
  await questions(k);
  const stopping = new AbortController();
  process.once("SIGINT", () => stopping.abort()).once("SIGTERM", () => stopping.abort());
  const [next] = await k.db.query("SELECT due FROM run WHERE id = 'routine new-customer-groups'");
  say(`Running. The next one is ${String(next?.["due"] ?? "due now")}. Press Ctrl+C to stop; it carries on where it was.`);
  await work(k, { signal: stopping.signal, onError: (error) => console.error(error instanceof Error ? error.message : error) });
}

async function main(): Promise<void> {
  if (command === "try") return tryIt();
  if (!["run", "start", "list", "show", "yes", "no", "retry", "stop", "rows"].includes(command)) return say(HELP);
  const k = await open(false, () => new Date());
  try {
    if (command === "run") {
      await begin(k);
      await untilQuiet(k);
    } else if (command === "start") {
      await keepGoing(k);
    } else if (command === "list") {
      const recent = await k.db.query("SELECT * FROM run WHERE parent IS NULL ORDER BY created DESC LIMIT 10");
      for (const run of recent as unknown as Run[]) await showRun(k, run);
    } else if (command === "show") {
      await showRun(k, await find(k, target));
    } else if (command === "rows") {
      await rows(k);
    } else {
      const { id, question } = await find(k, target);
      if (command === "retry") await retry(k, ME, id);
      else if (command === "stop") await stop(k, ME, id);
      else await answer(k, ME, id, { yes: command === "yes", seen: question?.seen ?? "", always: flags.always });
      await untilQuiet(k);
    }
    if (command !== "start") await questions(k);
  } finally {
    await k.db.close();
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Refused ? error.message : error);
  process.exit(1); // A database left open would keep it going.
});
