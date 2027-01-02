// Faults against the real host, DBOS and Postgres, with a fake source, warehouse and Dagster.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "pg";

const FAKE = "/tmp/fake";
const CONTROL = "/tmp/control";
/** The two kinds of load, which every fault below is tried on. */
const SOURCES = ["roster", "shopify_orders"];
/** Two connections of one source, and a load with no history that shares Shopify orders' limit. */
const OTHERS = ["veracore_east", "veracore_west2", "shopify_products"];
const CLIENT = "/tmp/client.yaml";
for (const s of [...SOURCES, ...OTHERS]) mkdirSync(`${CONTROL}/${s}`, { recursive: true });
mkdirSync(FAKE);

function client(schedule: string): void {
  const dated = `{history_start: 2026-11-25, schedule: ${schedule}}`;
  const each = [
    ...SOURCES.map((s) => `${s}: ${dated}`),
    `veracore: {east: ${dated}, west2: ${dated}}`,
    `shopify_products: {schedule: ${schedule}}`,
  ];
  writeFileSync(
    CLIENT,
    `version: 1\nclient: fixture\nwarehouse: snowflake\nreporting_time_zone: America/Los_Angeles\nsources: {${each.join(", ")}}\n`,
  );
}

// Dagster: the schedule is stopped, and builds run for a moment, one at a time.
const builds = new Map<string, { runId: string; begins: number; ends: number }>();
let buildMs = 500;
const shownBuild = ([value, { runId, begins, ends }]: [string, { runId: string; begins: number; ends: number }]) => {
  const now = Date.now();
  const status = now < begins ? "QUEUED" : now < ends ? "STARTED" : "SUCCESS";
  return { runId, status, tags: [{ key: "analytics/dbos-request", value }] };
};
let dagsterBusy = 0;
createServer((request, reply) => {
  void text(request).then((body) => {
    const { query, variables } = JSON.parse(body);
    const tag = (tags: { key: string; value: string }[]) =>
      tags.find((t) => t.key === "analytics/dbos-request")?.value ?? "";
    let data: object = {};
    if (query.includes("launchRun")) {
      const begins = Math.max(Date.now(), ...[...builds.values()].map((b) => b.ends));
      const runId = `b${String(builds.size)}`;
      builds.set(tag(variables.params.executionMetadata.tags), { runId, begins, ends: begins + buildMs });
      data = { launchRun: { run: { runId: "b" } } };
    } else if (query.includes("Idle")) {
      data = {
        runsOrError: { count: dagsterBusy },
        scheduleOrError: { scheduleState: { status: "STOPPED" } },
      };
    } else {
      const { tags, runIds, statuses } = variables.filter;
      const results = [...builds].map(shownBuild).filter(
        (b) =>
          (tags === undefined || b.tags[0]?.value === tag(tags)) &&
          (runIds === undefined || runIds.includes(b.runId)) &&
          (statuses === undefined || statuses.includes(b.status)),
      );
      data = { runsOrError: { results } };
    }
    reply.end(JSON.stringify({ data }));
  });
}).listen(3999);

let host: ChildProcess;
async function start(env: Record<string, string> = {}): Promise<void> {
  host = spawn("node", ["/worker/src/main.ts"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      FAKE,
      LOADS: [...SOURCES, ...OTHERS].join(","),
      LOAD_CONTROL: CONTROL,
      LOAD_JOB: "python /tests/fake_job.py",
      ANALYTICS_CLIENT_CONFIG: CLIENT,
      DAGSTER_URL: "http://127.0.0.1:3999",
      BUILD_POLL_MS: "100",
      RETRY_SECONDS: "0.2",
      ...env,
    },
  });
  await new Promise((ready) => host.stdout?.once("data", ready));
}
async function end(signal: NodeJS.Signals): Promise<void> {
  const gone = new Promise((done) => host.once("exit", done));
  host.kill(signal);
  await gone;
}

// biome-ignore lint: answers are checked by the assertions.
type Answer = any;
async function raw(source: string, request: object): Promise<Answer> {
  const socket = connect(`${CONTROL}/${source}/worker.sock`);
  socket.write(`${JSON.stringify(request)}\n`);
  return JSON.parse(await text(socket));
}
async function say(source: string, request: object): Promise<Answer> {
  const answer = await raw(source, request);
  assert.ok("value" in answer, JSON.stringify(answer));
  return answer.value;
}
async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<T> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(50)) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Never saw ${what}`);
}
const ended = async (source: string, id: string): Promise<Answer> =>
  until(`the end of ${id}`, async () => {
    const run = await say(source, { op: "get", id });
    return run.endedAt === undefined ? undefined : run;
  });
const lines = async (source: string, id: string): Promise<string[]> =>
  (await say(source, { op: "logs", id, limit: 99 })).events.map((e: Answer) => e.message);
const has = (name: string) => existsSync(`${FAKE}/${name}`);
const put = (name: string, value = "") => writeFileSync(`${FAKE}/${name}`, value);
const pages = () => (has("pages") ? readFileSync(`${FAKE}/pages`, "utf8").trim().split("\n") : []);
const lastPage = () => Number(pages().at(-1)?.split(" ")[1]) * 1000;
const reading = async () => until("a page", () => pages().length > 1);
const alive = (pid: number) => {
  try {
    return !readFileSync(`/proc/${String(pid)}/stat`, "utf8").includes(") Z ");
  } catch {
    return false;
  }
};
const clear = () => {
  for (const f of ["go", "mode", "pages", "publishing", "pid"]) rmSync(`${FAKE}/${f}`, { force: true });
};
const begin = async (source: string): Promise<string> =>
  (await say(source, { op: "start", actor: "a@example.com" })).id;

const tests: [string, (source: string) => Promise<void>][] = [
  [
    "a run loads, publishes and builds once",
    async (source) => {
      put("go");
      const id = await begin(source);
      const run = await ended(source, id);
      assert.equal(run.status, "succeeded", JSON.stringify(run));
      assert.equal(run.startedBy, "a@example.com");
      assert.ok(builds.has(id) && run.about.includes("dbt_build b"));
      assert.ok((await lines(source, id)).includes("Read contacts: 15"));
      const stages = run.stages.map((s: Answer) => s.stage);
      assert.equal(stages[0], "loading");
      assert.equal(stages.at(-1), "building");
    },
  ],
  [
    "a cancel between two parts keeps the first and stops the second",
    async (source) => {
      put("mode", "parts");
      const id = await begin(source);
      await until("the first part", async () => (await lines(source, id)).includes("Published and recorded"));
      await until("the second read", () => pages().length > 1);
      assert.notEqual((await say(source, { op: "get", id })).cancelable, false);
      assert.deepEqual(await say(source, { op: "cancel", id }), { canceled: true });
      assert.equal((await ended(source, id)).status, "canceled");
      const stopped = pages().length;
      await sleep(500);
      assert.ok(pages().length <= stopped + 1 && !builds.has(id));
      rmSync(`${FAKE}/mode`);
      put("go");
      const next = await begin(source);
      assert.equal((await ended(source, next)).status, "succeeded");
    },
  ],
  [
    "a cancel stops the read, and the next run waits for it to be gone",
    async (source) => {
      const id = await begin(source);
      await reading();
      const queued = await begin(source);
      assert.deepEqual(await say(source, { op: "cancel", id: queued }), { canceled: true });
      assert.deepEqual(await say(source, { op: "cancel", id }), { canceled: true });
      const at = Date.now();
      assert.equal((await ended(source, id)).status, "canceled");
      assert.equal((await ended(source, queued)).status, "canceled");
      await sleep(1000);
      assert.ok(lastPage() < at + 300);
      assert.ok(!builds.has(id) && !builds.has(queued));
      put("go");
      assert.equal((await ended(source, await begin(source))).status, "succeeded");
    },
  ],
  [
    "a read that ignores the cancel is killed before the next run starts",
    async (source) => {
      put("mode", "deaf");
      const id = await begin(source);
      await reading();
      const pid = Number(readFileSync(`${FAKE}/pid`, "utf8"));
      await say(source, { op: "cancel", id });
      const next = await begin(source);
      await until("the next read", () => Number(readFileSync(`${FAKE}/pid`, "utf8")) !== pid);
      assert.ok(!alive(pid));
      put("go");
      assert.equal((await ended(source, next)).status, "succeeded");
    },
  ],
  [
    "a frozen read is killed",
    async (source) => {
      const id = await begin(source);
      await reading();
      const pid = Number(readFileSync(`${FAKE}/pid`, "utf8"));
      process.kill(pid, "SIGSTOP");
      await say(source, { op: "cancel", id });
      await until("its end", () => !alive(pid), 7000);
    },
  ],
  [
    "a killed read is tried again",
    async (source) => {
      const id = await begin(source);
      await reading();
      process.kill(Number(readFileSync(`${FAKE}/pid`, "utf8")), "SIGKILL");
      put("go");
      assert.equal((await ended(source, id)).status, "succeeded");
      assert.ok((await lines(source, id)).some((l) => l.includes("ended without an answer")));
    },
  ],
  [
    "a failure is tried again, and its text stays in Python",
    async (source) => {
      put("mode", "fail");
      put("go");
      const id = await begin(source);
      assert.equal((await ended(source, id)).status, "succeeded");
      const said = (await lines(source, id)).join("\n");
      assert.ok(said.includes("KeyError at") && !said.includes("secret"), said);
    },
  ],
  [
    "a refusal isn't tried again, and its words reach the run",
    async (source) => {
      put("mode", "refuse");
      const id = await begin(source);
      const run = await ended(source, id);
      assert.equal(run.status, "failed");
      assert.equal(run.reason, "The key needs replacing.");
      assert.ok(!has(`try-${id.split("-")[1] ?? ""}-1`) && !builds.has(id));
    },
  ],
  [
    "a host killed during a read goes on in the next host",
    async (source) => {
      const id = await begin(source);
      await reading();
      await end("SIGKILL");
      await sleep(4000);
      put("go");
      await start();
      assert.equal((await ended(source, id)).status, "succeeded");
      assert.ok(builds.has(id));
    },
  ],
  [
    "a host replaced during a read goes on in the next host",
    async (source) => {
      const id = await begin(source);
      await reading();
      await end("SIGTERM");
      put("go");
      await start();
      assert.equal((await ended(source, id)).status, "succeeded");
    },
  ],
  [
    "a host killed while publishing publishes once",
    async (source) => {
      await end("SIGTERM");
      await start({ PUBLISH_SECONDS: "1.5" });
      put("go");
      const id = await begin(source);
      await until("publishing", () => has("publishing"));
      await sleep(2000);
      await end("SIGKILL");
      await sleep(3500);
      await start();
      assert.equal((await ended(source, id)).status, "succeeded");
    },
  ],
  [
    "a cancel while publishing is settled one way",
    async (source) => {
      await end("SIGTERM");
      await start({ PUBLISH_SECONDS: "1" });
      put("go");
      const id = await begin(source);
      await until("publishing", () => has("publishing"));
      const { canceled } = await say(source, { op: "cancel", id });
      const run = await ended(source, id);
      assert.equal(run.status, canceled ? "canceled" : "succeeded");
      assert.equal(builds.has(id), !canceled);
      await end("SIGTERM");
      await start();
    },
  ],
  [
    "every database connection dropping leaves the run going",
    async (source) => {
      const id = await begin(source);
      await reading();
      const pid = readFileSync(`${FAKE}/pid`, "utf8");
      await db.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where pid<>pg_backend_pid() and usename='dagster'",
      );
      await sleep(1500);
      put("go");
      assert.equal((await ended(source, id)).status, "succeeded");
      assert.equal(readFileSync(`${FAKE}/pid`, "utf8"), pid);
    },
  ],
  [
    "Dagster running the load stops ours",
    async (source) => {
      dagsterBusy = 1;
      const id = await begin(source);
      const run = await ended(source, id);
      dagsterBusy = 0;
      assert.equal(run.status, "failed");
      assert.equal(pages().length, 0);
    },
  ],
  [
    "the time comes from client.yaml, and missed starts run once",
    async (source) => {
      put("go");
      client('{refresh: daily, at: "07:10"}');
      const before = await say(source, { op: "switch", on: true });
      const [turned] = before.schedules;
      assert.ok(turned.on && turned.next);
      const moved = await say(source, { op: "reread" });
      assert.equal(moved.schedules[0].cron, "10 7 * * *");
      assert.equal(moved.schedules[0].next.slice(13, 16), ":10");
      client("{refresh: hourly}");
      const kept = await say(source, { op: "reread" });
      assert.ok(kept.refused.includes("one daily time"));
      assert.equal(kept.schedules[0].cron, "10 7 * * *");
      client("{refresh: daily}");
      const was = (await say(source, { op: "past", since: "2020-01-01" })).runs.length;
      await db.query(
        "update load_worker.loads set due=now()-interval '3 days' where source=$1",
        [source],
      );
      await until("the late start", async () => {
        const { last } = (await say(source, { op: "status" })).schedules[0];
        return last?.endedAt !== undefined;
      });
      await sleep(1500);
      const { runs } = await say(source, { op: "past", since: "2020-01-01" });
      assert.equal(runs.length, was + 1);
      const after = await say(source, { op: "switch", on: false });
      assert.ok(!after.schedules[0].on && after.schedules[0].next === null);
    },
  ],
  [
    "the weekly audit keeps its own time and switch, and waits while the refresh is off",
    async (source) => {
      put("go");
      const audit = `${source}_weekly_audit_schedule`;
      const now = async () => (await say(source, { op: "status" })).schedules;
      if (source === "roster") {
        assert.equal((await now()).length, 1);
        assert.ok("error" in (await raw(source, { op: "start", schedule: audit })));
        return;
      }
      const claims = () =>
        has("claims")
          ? readFileSync(`${FAKE}/claims`, "utf8").split("\n").filter((l) => l === `${source} audit`).length
          : 0;
      const late = async () =>
        db.query("update load_worker.audits set due=now()-interval '9 days' where source=$1", [source]);
      const passed = async () =>
        until("the next audit", async () => {
          const { rows } = await db.query("select due>now() as ok from load_worker.audits where source=$1", [source]);
          return rows[0].ok;
        });
      const [, waiting] = await now();
      assert.ok(waiting.name === audit && waiting.on && waiting.next === null);
      assert.ok(waiting.cron.endsWith(" 1 * * 0"), waiting.cron);
      await late();
      await passed();
      assert.equal(claims(), 0);

      await say(source, { op: "switch", on: true });
      assert.ok((await now())[1].next);
      await late();
      const ran = await until("the audit", async () => {
        const { last } = (await now())[1];
        return last?.endedAt !== undefined && last;
      });
      assert.ok(ran.status === "succeeded" && ran.schedule === audit && builds.has(ran.id));
      assert.equal(claims(), 1);

      await say(source, { op: "switch", schedule: audit, on: false });
      const [refresh, off] = await now();
      assert.ok(refresh.on && !off.on && off.next === null);
      await late();
      await passed();
      assert.equal(claims(), 1);

      const { id } = await say(source, { op: "start", schedule: audit, actor: "a@example.com" });
      assert.equal((await ended(source, id)).schedule, audit);
      assert.equal(claims(), 2);
      await say(source, { op: "switch", schedule: audit, on: true });
      await say(source, { op: "switch", on: false });
    },
  ],
  [
    "history loads only the missing days, in parts, with one build",
    async (source) => {
      put("go");
      const was = builds.size;
      const { days } = await say(source, { op: "history" });
      assert.equal(days.loaded, 2);
      const asked = { op: "backfill", from: "2026-11-28", to: "2026-12-06", actor: "a@b.c" };
      const made = await say(source, asked);
      assert.equal(made.alreadyLoaded, 2);
      assert.equal(made.runs, source === "roster" ? 3 : 7);
      assert.ok((await raw(source, asked)).error.includes("already running"));
      const { id } = made.historyLoad;
      const done = await until("the history load", async () => {
        const found = await say(source, { op: "batch", id });
        return found.status === "running" ? undefined : found;
      });
      assert.equal(done.status, "succeeded");
      assert.equal(done.loaded, 7);
      assert.equal(builds.size, was + 1);
      assert.ok((await raw(source, { ...asked, from: "2020-01-01" })).error.includes("outside"));
    },
  ],
  [
    "canceling history stops every part",
    async (source) => {
      const asked = { op: "backfill", from: "2026-12-03", to: "2026-12-11" };
      const { historyLoad } = await say(source, asked);
      await reading();
      const done = await say(source, { op: "cancelBatch", id: historyLoad.id });
      assert.equal(done.status, "canceled");
      assert.equal(done.canceled, 9);
    },
  ],
];

const waits = async (source: string, id: string, why: string) =>
  until(`${source} waiting`, async () => (await lines(source, id)).some((l) => l.startsWith("Waiting") && l.includes(why)));
const succeeded = async (source: string, id: string) =>
  assert.equal((await ended(source, id)).status, "succeeded");

/** What takes several loads. Each runs once. */
const together: [string, () => Promise<void>][] = [
  [
    "each connection is a load of its own, with its own history",
    async () => {
      put("go");
      const run = await ended("veracore_west2", await begin("veracore_west2"));
      assert.ok(run.status === "succeeded" && run.job === "veracore_west2_load");
      assert.equal((await say("veracore_east", { op: "past", since: "2026-01-01" })).runs.length, 0);
      assert.ok((await say("veracore_east", { op: "history" })).days.missingDays > 0);
    },
  ],
  [
    "a load with no history runs, and says so when asked for some",
    async () => {
      put("go");
      await succeeded("shopify_products", await begin("shopify_products"));
      assert.equal((await say("shopify_products", { op: "history" })).days, undefined);
      const asked = await raw("shopify_products", { op: "backfill" });
      assert.ok(asked.error.includes("no history"));
    },
  ],
  [
    "loads that share an API limit read in turn, and others read beside them",
    async () => {
      rmSync(`${FAKE}/reads`, { force: true });
      const reads = () => (has("reads") ? readFileSync(`${FAKE}/reads`, "utf8").trim().split("\n") : []);
      const orders = await begin("shopify_orders");
      await until("orders", () => reads().length === 1);
      const products = await begin("shopify_products");
      await waits("shopify_products", products, "API limit");
      const east = await begin("veracore_east");
      await until("a second read", () => reads().length === 2);
      const west = await begin("veracore_west2");
      await waits("veracore_west2", west, "other loads");
      const last = (await say("veracore_west2", { op: "get", id: west })).stages.at(-1);
      assert.ok(last.stage === "waiting" && last.why.includes("other loads"), JSON.stringify(last));
      assert.deepEqual(reads(), ["start shopify_orders", "start veracore_east"]);

      // A cancel frees its place in the line at once.
      const at = Date.now();
      assert.deepEqual(await say("shopify_products", { op: "cancel", id: products }), { canceled: true });
      assert.equal((await ended("shopify_products", products)).status, "canceled");
      assert.ok(Date.now() - at < 1000);
      const again = await begin("shopify_products");
      await waits("shopify_products", again, "API limit");
      put("go");
      await succeeded("shopify_orders", orders);
      await succeeded("shopify_products", again);
      await succeeded("veracore_east", east);
      await succeeded("veracore_west2", west);
      const all = reads();
      assert.ok(all.indexOf("end shopify_orders") < all.indexOf("start shopify_products"));
      assert.equal(all.filter((l) => l === "start shopify_products").length, 1);
    },
  ],
  [
    "a refresh reads before the history already waiting",
    async () => {
      rmSync(`${FAKE}/reads`, { force: true });
      const first = await begin("shopify_products");
      await reading();
      const asked = { op: "backfill", from: "2026-12-04", to: "2026-12-04" };
      // Roster and Shopify orders don't share a limit, so the place in memory decides here.
      const second = await begin("veracore_east");
      await until("two reads", () => readFileSync(`${FAKE}/reads`, "utf8").split("\n").length === 3);
      const { historyLoad } = await say("veracore_west2", asked);
      await until("history waiting", async () => {
        const { runs } = await say("veracore_west2", { op: "past", since: "2026-01-01" });
        return runs[0] !== undefined && (await lines("veracore_west2", runs[0].id)).some((l) => l.startsWith("Waiting"));
      });
      const roster = await begin("roster");
      await waits("roster", roster, "other loads");
      await say("shopify_products", { op: "cancel", id: first });
      await until("roster", () => readFileSync(`${FAKE}/reads`, "utf8").includes("start roster"));
      assert.ok(!readFileSync(`${FAKE}/reads`, "utf8").includes("start veracore_west2"));
      put("go");
      await succeeded("roster", roster);
      await succeeded("veracore_east", second);
      await until("history", async () =>
        (await say("veracore_west2", { op: "batch", id: historyLoad.id })).endedAt,
      );
    },
  ],
  [
    "loads that end during a build share the next one",
    async () => {
      put("go");
      await until("no build", () => [...builds.values()].every((b) => b.ends < Date.now()));
      // Long enough for the other three loads to end during it on a busy machine.
      buildMs = 10_000;
      const was = builds.size;
      const first = await begin("roster");
      await until("a build", () => builds.has(first));
      const rest = ["shopify_orders", "veracore_east", "veracore_west2"];
      const ids = await Promise.all(rest.map(begin));
      for (const [i, source] of rest.entries()) await succeeded(source, ids[i] ?? "");
      await succeeded("roster", first);
      assert.equal(builds.size, was + 2);
      buildMs = 500;
    },
  ],
];

const db = new Client({
  host: "postgres",
  user: "dagster",
  database: "dagster",
  password: process.env.DAGSTER_POSTGRES_PASSWORD,
});
await db.connect();
client("{refresh: daily}");
await start();
assert.ok((await raw("roster", { op: "start" })).error.includes("switched on"));
for (const s of [...SOURCES, ...OTHERS]) writeFileSync(`${CONTROL}/${s}/active`, "");
let failed = 0;
const only = process.argv[2];
const everything = [
  ...tests.map(([name, test]) => ({ name, sources: SOURCES, test })),
  ...together.map(([name, test]) => ({ name, sources: ["together"], test })),
];
for (const { name, sources, test } of everything) {
  for (const source of sources) {
    if (only !== undefined && !name.includes(only)) continue;
    clear();
    const began = Date.now();
    try {
      await test(source);
      console.log(`ok   ${source}: ${name} (${String(Date.now() - began)} ms)`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL ${source}: ${name}\n${String(error instanceof Error ? error.stack : error)}`);
      for (const r of await db.query("select run,message from load_worker.logs order by seq desc limit 8").then((x) => x.rows)) console.log("    ", r.run.slice(0, 20), r.message);
      await end("SIGKILL");
      put("go");
      await sleep(4000);
      await start();
      await db.query("update load_worker.loads set enabled=false");
    }
  }
}
await end("SIGTERM");
console.log(failed === 0 ? "passed" : `${String(failed)} failed`);
process.exit(failed === 0 ? 0 : 1);
