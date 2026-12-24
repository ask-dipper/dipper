// The scheduled passes over stores in memory: what each does without the web server, what is kept
// and logged of it, and that two processes never make the same one at once.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, setSystemTime, spyOn, afterEach } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepoWith } from "../commands/client-repo.ts";
import type { Alert } from "../alerts/schema.ts";
import type { Config } from "../config.ts";
import { coverageReply } from "../cube/fake.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import { runCommand } from "../registry.ts";
import type { SendMail } from "../email.ts";
import type { OpenStores } from "../store-types.ts";
import { memoryStores } from "../stores.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";
import type { UsageEvent } from "../usage/events.ts";
import { openSchedule } from "./open.ts";
import { PASS_ANSWERS, playPasses } from "./pass-scenario.ts";
import { memoryPasses } from "./pass-store.ts";
import type { ScheduleServices } from "./work.ts";

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
  cube.members.set("finance", [{ name: "orders.count", kind: "measure", type: "number" }]);
});

const CLIENT = "timezone: America/New_York\nweek_start: monday\n";
const NOW = new Date("2026-11-18T14:00:30.000Z");
const LOW: Alert = {
  id: "low",
  owner: "sam@acme.com",
  name: "Orders are low",
  note: null,
  query: { measures: ["orders.count"] },
  sql: "SELECT orders_count AS value, orders_count < 10 AS triggered FROM result",
  schedule: "0 * * * *",
  options: {},
  channel: "email",
  app: null,
  state: "active",
  pausedReason: null,
  lastRun: null,
  createdAt: "2026-11-18T13:30:00.000Z",
  updatedAt: "2026-11-18T13:30:00.000Z",
  checkedSince: "2026-11-18T13:30:00.000Z",
  toldAt: null,
};

let stores: OpenStores;
let events: UsageEvent[];
let mails: Parameters<SendMail>[0][];
let reported: [string, unknown][];
let config: Config;

beforeEach(async () => {
  setSystemTime(NOW);
  const repoDir = await clientRepoWith("dipper.config.yaml", CLIENT, false);
  config = { repoDir, cube: fake.cube };
  events = [];
  mails = [];
  reported = [];
  const memory = memoryStores((error) => {
    throw error;
  });
  stores = { ...memory, usage: { ...memory.usage, record: (event) => events.push(event) } };
});
afterEach(() => {
  setSystemTime();
});

const open = (services: Partial<ScheduleServices> = {}, over: Partial<OpenStores> = {}) =>
  openSchedule(
    config,
    { ...stores, ...over },
    {
      report: (pass, error) => reported.push([pass, error]),
      mail: async (mail) => {
        mails.push(mail);
        return Promise.resolve();
      },
      ...services,
    },
  );
const turn = { now: () => new Date() };
const ordersAre = (count: number): void => {
  fake.replies.push({
    annotation: {
      measures: { "orders.count": { title: "Orders", shortTitle: "Orders", type: "number" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": String(count) }],
  });
};

/** A Dagster whose history trim, applied by omar, has succeeded, with the replies that say so. */
async function trimmed() {
  const dagster = await startFakeDagster();
  const trim = {
    runId: "trim",
    status: "SUCCESS",
    jobName: "source_history_trim",
    creationTime: 1,
    startTime: 1,
    endTime: 2,
    hasTerminatePermission: true,
    tags: [
      { key: "dipper/started-by", value: "omar@acme.com" },
      { key: "dipper/trim-apply", value: "klaviyo/2026-01-01" },
    ],
  };
  const report = Object.entries({
    source: "klaviyo",
    cutoff: "2026-01-01",
    mode: "apply",
    reporting_time_zone: "America/New_York",
    receipt_run: "trim",
  }).map(([label, text]) => ({ label, text }));
  const event = {
    __typename: "ExecutionStepOutputEvent",
    stepKey: "trim_history",
    metadataEntries: report,
  };
  const eventConnection = { cursor: "1", hasMore: false, events: [event] };
  const runs = (...results: object[]) => ({ runsOrError: { __typename: "Runs", results } });
  const read = [
    { runOrError: { __typename: "Run", ...trim, eventConnection } },
    { succeeded: { __typename: "Runs", results: [] } },
  ];
  config = { ...config, dagsterUrl: dagster.url };
  return { dagster, trim, runs, read };
}

it("keeps leases and passes in memory", async () => {
  expect(await playPasses(memoryPasses())).toEqual(PASS_ANSWERS);
});

describe("a timer's pass", () => {
  it("runs a due alert as its owner, emails it, and is recorded as Dipper's own call", async () => {
    await stores.alerts.create(LOW);
    ordersAre(3);
    const schedule = open();
    expect(await schedule.onTimer("alerts", turn)).toEqual({
      pass: "alerts",
      acted: 1,
      errors: [],
    });
    expect(reported).toEqual([]);
    expect(mails).toMatchObject([{ to: "sam@acme.com" }]);
    expect(events).toMatchObject([
      { command: "schedule.run", person: "dipper", surface: "schedule", app: null, ok: true },
    ]);
  });

  it("records no usage when nothing was due, and still keeps that it ran", async () => {
    const schedule = open();
    await schedule.onTimer("alerts", turn);
    expect(events).toEqual([]);
    const { passes } = await schedule.status();
    expect(passes[0]).toMatchObject({
      pass: "alerts",
      lastStartedAt: NOW.toISOString(),
      lastActedAt: null,
      lastError: null,
      next: "2026-11-18T14:01:30.000Z",
      late: false,
    });
  });

  it("deletes old runs with no AI model set", async () => {
    await stores.alerts.create(LOW);
    const old = { outcome: "false", row: null, asOf: null, error: null, sent: false } as const;
    await stores.alerts.addRun("low", { at: "2026-08-01T00:00:00.000Z", ...old });
    expect(await open().onTimer("retention", turn)).toMatchObject({ acted: 1 });
    expect(await stores.alerts.runs("low", 10)).toEqual([]);
  });

  it("rolls usage up once a day, and again after a day it failed", async () => {
    const days: string[] = [];
    let broken = true;
    const schedule = open(
      {},
      {
        rollUp: async (day) => {
          if (broken) {
            throw new Error("password=hunter2 is wrong");
          }
          days.push(day);
          return Promise.resolve();
        },
      },
    );
    expect((await rejectionOf(schedule.onTimer("usage_rollup", turn))).message).toMatch(/hunter2/);
    const failed = (await schedule.status()).passes.find(({ pass }) => pass === "usage_rollup");
    // The kind of error only: its words may hold what someone wrote, or a secret.
    expect(failed?.lastError).toEqual({ at: NOW.toISOString(), error: "Error" });
    // The timer tries again within the hour, not at the next midnight.
    expect(failed?.next).toBe("2026-11-18T15:00:30.000Z");
    broken = false;
    await schedule.onTimer("usage_rollup", turn);
    const worked = (await schedule.status()).passes.find(({ pass }) => pass === "usage_rollup");
    expect(worked?.next).toBe("2026-11-19T00:00:00.000Z");
    await schedule.onTimer("usage_rollup", turn);
    setSystemTime(new Date("2026-11-19T00:10:00.000Z"));
    await schedule.onTimer("usage_rollup", turn);
    expect(days).toEqual(["2026-11-18", "2026-11-19"]);
  });

  it("starts a trim's build as Dipper's own call, not the developer's who trimmed", async () => {
    const { dagster, trim, runs, read } = await trimmed();
    // The pass finds no build. By the time the command holds the repo's lock, there is one.
    const build = { ...trim, runId: "build", jobName: "dbt_build" };
    for (const data of [runs(trim), runs(), ...read, ...read, runs(build)]) {
      dagster.replies.push({ body: { data } });
    }
    try {
      expect(await open().onTimer("trim_builds", turn)).toMatchObject({ acted: 1, errors: [] });
    } finally {
      dagster.close();
    }
    expect(reported).toEqual([]);
    expect(events.map(({ command, person }) => [command, person])).toEqual([
      ["schedule.run", "dipper"],
    ]);
  });

  it.each([
    ["has left", "people: []\n"],
    ["is no longer a developer", "people: [{ email: omar@acme.com, role: editor }]\n"],
  ])("says once that a trim's build waits when who applied it %s", async (_which, access) => {
    await writeFile(join(config.repoDir, "access.yaml"), access);
    const { dagster, trim, runs, read } = await trimmed();
    const schedule = open();
    const errors: string[][] = [];
    try {
      for (let pass = 0; pass < 3; pass += 1) {
        for (const data of [runs(trim), runs(), ...read]) {
          dagster.replies.push({ body: { data } });
        }
        const made = await schedule.onTimer("trim_builds", turn);
        errors.push(made === "running" ? [made] : made.errors);
      }
    } finally {
      dagster.close();
    }
    expect(errors).toEqual([["forbidden"], [], []]);
    expect(reported).toMatchObject([
      ["trim_builds", { message: matching(/load\.history\.trim\.rebuild with run trim/u) }],
    ]);
    const status = (await schedule.status()).passes.find(({ pass }) => pass === "trim_builds");
    expect(status?.lastError).toMatchObject({ error: "forbidden" });
  });

  it("doesn't count a turn the process stopped as a failure", async () => {
    const stopping = new AbortController();
    const schedule = open(
      {},
      {
        rollUp: async () => {
          stopping.abort();
          return Promise.reject(new Error("aborted"));
        },
      },
    );
    await schedule.onTimer("usage_rollup", { ...turn, signal: stopping.signal });
    const { passes } = await schedule.status();
    expect(passes.map(({ lastError }) => lastError)).toEqual(passes.map(() => null));
  });
});

describe("schedule.run", () => {
  const as = (schedule: ReturnType<typeof open>, email = "omar@acme.com") => ({
    ...fake.as(email, config.repoDir),
    ...stores,
    schedule,
  });

  it("makes a pass once, and refuses while another process makes it", async () => {
    const gate = Promise.withResolvers<undefined>();
    const slow = { rollUp: async () => gate.promise };
    const [server, cli] = [open({}, slow), open({}, slow)];
    const going = server.onTimer("usage_rollup", turn);
    await Bun.sleep(0);
    const status = await cli.status();
    expect(status.passes.find(({ pass }) => pass === "usage_rollup")?.running).toBe(true);
    const refused = await runCommand("schedule.run", { pass: "usage_rollup" }, as(cli));
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    gate.resolve(undefined);
    expect(await going).toMatchObject({ acted: 1 });
    const after = await runCommand("schedule.run", { pass: "usage_rollup" }, as(cli));
    expect(after).toMatchObject({ ok: true, result: { acted: 0 } });
  });

  it("says why this process can't make a pass", async () => {
    const reply = await runCommand("schedule.run", { pass: "routines" }, as(open()));
    expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    const { passes } = await open().status();
    expect(
      passes.filter(({ unavailable }) => unavailable !== null).map(({ pass }) => pass),
    ).toEqual(["routines", "summaries", "home_mirror", "trim_builds"]);
  });

  it("answers a failure by its kind, and reports the rest to the process's log", async () => {
    const schedule = open(
      {},
      { rollUp: async () => Promise.reject(new TypeError("sam@acme.com did it")) },
    );
    const reply = await runCommand("schedule.run", { pass: "usage_rollup" }, as(schedule));
    expect(reply).toMatchObject({
      ok: false,
      error: { code: "upstream", message: "The usage_rollup pass failed (TypeError)." },
    });
    expect(reported).toHaveLength(1);
  });

  it("is for developers and admins", async () => {
    for (const [email, ok] of [
      ["omar@acme.com", true],
      ["nia@acme.com", true],
      ["li@acme.com", false],
    ] as const) {
      expect(
        await runCommand("schedule.run", { pass: "retention" }, as(open(), email)),
      ).toMatchObject({ ok });
      expect(await runCommand("schedule.status", {}, as(open(), email))).toMatchObject({ ok });
    }
  });
});

describe("an alert over many runs", () => {
  const HOUR = 60 * 60_000;
  const FAILED = {
    outcome: "failed",
    row: null,
    asOf: null,
    error: "Cube is down",
    sent: false,
  } as const;
  const pass = async (hours: number, services: Partial<ScheduleServices> = {}) => {
    setSystemTime(new Date(NOW.getTime() + hours * HOUR));
    await open(services).onTimer("alerts", turn);
  };
  /** The owner's command, a minute after what came before. */
  const as = async (command: string, input: object) => {
    setSystemTime(new Date(Date.now() + 60_000));
    const context = { ...fake.as("sam@acme.com", config.repoDir), ...stores, ...turn };
    return runCommand(command, input, context);
  };
  /** The source's coverage, which hasn't moved, as each run reads it before the orders. */
  const sourceStands = (): void => {
    fake.replies.push(coverageReply({ shopify_orders: "2026-11-18T05:00:00.000Z" }));
  };
  const lastRun = async () => (await stores.alerts.runs("low", 1))[0];

  beforeEach(() => {
    fake.cubeMeta.set("orders", { sources: ["shopify_orders"] });
  });
  afterEach(() => {
    fake.cubeMeta.clear();
  });

  it("sends once while its check stays true, however many runs that takes", async () => {
    fake.cubeMeta.clear();
    await stores.alerts.create(LOW);
    ordersAre(3);
    await pass(0);
    for (let hour = 1; hour <= 251; hour++) {
      const at = new Date(NOW.getTime() + hour * HOUR).toISOString();
      const skipped = {
        outcome: "skipped",
        row: null,
        asOf: null,
        error: null,
        sent: false,
      } as const;
      await stores.alerts.addRun("low", { at, ...skipped });
    }
    ordersAre(3);
    await pass(252);
    expect(await lastRun()).toMatchObject({ outcome: "true", sent: false });
    expect(mails).toHaveLength(1);
  });

  it("repeats after more hours than the runs it looks back on", async () => {
    fake.cubeMeta.clear();
    await stores.alerts.create({ ...LOW, options: { repeatEveryHours: 336 } });
    ordersAre(3);
    await pass(0);
    await stores.alerts.forgetRuns("2027-01-01T00:00:00.000Z");
    for (const hour of [335, 336]) {
      ordersAre(3);
      await pass(hour);
    }
    expect(mails.map(({ subject }) => subject)).toEqual([
      "Alert: Orders are low",
      "Still true: Orders are low",
    ]);
  });

  it("tries a changed check on the same data, and sends when it is already true", async () => {
    await stores.alerts.create(LOW);
    sourceStands();
    ordersAre(3);
    await pass(0);
    sourceStands();
    ordersAre(3);
    const sql = "SELECT orders_count AS value, orders_count < 5 AS triggered FROM result";
    expect(await as("alert.update", { id: "low", sql })).toMatchObject({ ok: true });
    sourceStands();
    ordersAre(3);
    await pass(1);
    expect(mails).toHaveLength(2);
  });

  it("doesn't send again after a rename, or the same check given again", async () => {
    await stores.alerts.create(LOW);
    ordersAre(3);
    fake.cubeMeta.clear();
    await pass(0);
    const { query, sql } = LOW;
    const same = { id: "low", name: "Few orders", query, sql };
    expect(await as("alert.update", same)).toMatchObject({ ok: true });
    ordersAre(3);
    await pass(1);
    expect(await lastRun()).toMatchObject({ outcome: "true", sent: false });
    expect(mails).toHaveLength(1);
  });

  it("tries a message that couldn't be sent again though the data hasn't moved", async () => {
    await stores.alerts.create(LOW);
    sourceStands();
    ordersAre(3);
    await pass(0, { mail: async () => Promise.reject(new Error("Postmark is down")) });
    sourceStands();
    ordersAre(3);
    await pass(1);
    expect(mails).toHaveLength(1);
    sourceStands();
    await pass(2);
    expect(await lastRun()).toMatchObject({ outcome: "skipped" });
  });

  it("doesn't check the same data again where there is no email to send on", async () => {
    await stores.alerts.create(LOW);
    sourceStands();
    ordersAre(3);
    await pass(0, { mail: undefined });
    sourceStands();
    await pass(1, { mail: undefined });
    expect(await lastRun()).toMatchObject({ outcome: "skipped" });
  });

  it("sends again when an expired alert is turned back on and is still true", async () => {
    await stores.alerts.create({ ...LOW, options: { expireAfterSending: true } });
    sourceStands();
    ordersAre(3);
    await pass(0);
    expect(await as("alert.resume", { id: "low" })).toMatchObject({ result: { state: "active" } });
    sourceStands();
    ordersAre(3);
    await pass(1);
    expect(mails).toHaveLength(2);
    expect(await stores.alerts.get("low")).toMatchObject({ state: "expired" });
  });

  it("gives an alert turned back on a new week before failures pause it", async () => {
    const old = { ...LOW, checkedSince: "2026-11-01T00:00:00.000Z" };
    await stores.alerts.create({ ...old, state: "paused", pausedReason: "It failed for 7 days." });
    for (const at of ["2026-11-08T14:00:00.000Z", "2026-11-15T14:00:00.000Z"]) {
      await stores.alerts.addRun("low", { at, ...FAILED });
    }
    await as("alert.resume", { id: "low" });
    // No reply is queued, so Cube fails.
    await pass(1);
    expect(await lastRun()).toMatchObject({ outcome: "failed" });
    expect(await stores.alerts.get("low")).toMatchObject({ state: "active" });
    expect(mails).toEqual([]);
  });
});

describe("an alert on personal data, whose owner may see it", () => {
  const EMAIL = "jane.doe@example.com";
  const personal = { pii: true };
  const run = async (days: number) => {
    setSystemTime(new Date(NOW.getTime() + days * 24 * 60 * 60_000));
    await open().onTimer("alerts", turn);
  };
  const said = () => mails.map(({ text }) => text).join("\n");

  beforeEach(async () => {
    const access = `people:
  - { email: sam@acme.com, role: viewer, groups: [finance], scopes: [pii] }
  - { email: nia@acme.com, role: viewer, admin: true, groups: [finance] }
groups: { finance: Finance }
`;
    await writeFile(join(config.repoDir, "access.yaml"), access);
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure", type: "number" },
      { name: "orders.email", kind: "dimension", type: "string", meta: personal },
      { name: "orders.birthday", kind: "dimension", type: "time", meta: personal },
    ]);
  });

  it("keeps the values a failed check quotes out of the emails and what an admin reads", async () => {
    await stores.alerts.create({
      ...LOW,
      query: { dimensions: ["orders.email"] },
      sql: "SELECT CAST(orders_email AS INTEGER) > 1 AS triggered FROM result",
      schedule: "0 9 * * *",
    });
    for (let day = 0; day < 8; day++) {
      fake.replies.push(
        cubeReply([{ "orders.email": EMAIL }], { dimensions: { "orders.email": "Email" } }),
      );
      await run(day);
    }
    expect(mails.map(({ subject }) => subject)).toEqual([
      "Alert not running: Orders are low",
      "Alert paused: Orders are low",
    ]);
    expect(said()).not.toContain(EMAIL);
    expect(said()).toContain("It reads personal data, so the error isn't sent.");
    const admin = { ...fake.as("nia@acme.com", config.repoDir), ...stores };
    const listed = await runCommand("alert.list", { everyone: true }, admin);
    expect(listed).toMatchObject({ ok: true, result: [{ state: "paused" }] });
    expect(JSON.stringify(listed)).not.toContain(EMAIL);
    // The owner's own history still says what went wrong.
    expect((await stores.alerts.runs("low", 1))[0]?.error).toContain(EMAIL);
  });

  it("withholds the values of a check whose moving dates are personal", async () => {
    const range = { operator: "in_last", count: 7, unit: "day", completed: true } as const;
    const dates = { dimension: "orders.birthday", range };
    await stores.alerts.create({ ...LOW, query: { ...LOW.query, dates } });
    ordersAre(3);
    await run(0);
    expect(said()).toContain("The check reads personal data, so its values aren't sent.");
    expect(said()).not.toContain("Value: 3");
  });
});

it("says a pass is late when no server makes it", async () => {
  const schedule = open();
  await schedule.onTimer("retention", turn);
  setSystemTime(new Date(NOW.getTime() + 4 * 60_000));
  const { passes, email, aiModel } = await schedule.status();
  expect(passes.find(({ pass }) => pass === "retention")?.late).toBe(true);
  // One this process can't make isn't late. Its reason says what to do.
  expect(passes.find(({ pass }) => pass === "routines")?.late).toBe(false);
  expect({ email, aiModel }).toEqual({ email: true, aiModel: false });
});

describe("alert.run", () => {
  const run = async (email: string, services: Partial<ScheduleServices> = {}) =>
    runCommand(
      "alert.run",
      { id: "low" },
      { ...fake.as(email, config.repoDir), ...stores, schedule: open(services) },
    );

  it("keeps the run and emails the owner again though they were already told", async () => {
    await stores.alerts.create(LOW);
    ordersAre(3);
    ordersAre(3);
    for (const second of [0, 1]) {
      setSystemTime(new Date(NOW.getTime() + second * 1000));
      expect(await run("sam@acme.com")).toMatchObject({
        ok: true,
        result: { id: "low", ran: { outcome: "true", sent: true }, problem: null },
      });
    }
    expect(mails).toHaveLength(2);
    expect(await stores.alerts.runs("low", 10)).toHaveLength(2);
  });

  it("runs a paused alert and leaves it paused", async () => {
    await stores.alerts.create({ ...LOW, state: "paused" });
    ordersAre(3);
    expect(await run("sam@acme.com")).toMatchObject({ result: { ran: { sent: true } } });
    expect(await stores.alerts.get("low")).toMatchObject({ state: "paused" });
  });

  it("says when there is no email to send on", async () => {
    await stores.alerts.create(LOW);
    ordersAre(3);
    const reply = await run("sam@acme.com", { mail: undefined });
    expect(reply).toMatchObject({
      result: {
        ran: { sent: false },
        problem:
          "This Dipper has no email set up, so nothing was sent. stack.config names the settings.",
      },
    });
  });

  it("promises another try only for a true check, the one message Dipper sends again", async () => {
    await stores.alerts.create({ ...LOW, options: { notifyWhenClear: true } });
    ordersAre(3);
    ordersAre(50);
    const mail = async () => Promise.reject(new Error("Postmark refused it"));
    const [fired, cleared] = [
      await run("sam@acme.com", { mail }),
      await run("sam@acme.com", { mail }),
    ];
    expect(fired).toMatchObject({
      result: {
        ran: { outcome: "true", sent: false },
        problem: "The email couldn't be sent. The alert tries again the next time it is true.",
      },
    });
    expect(cleared).toMatchObject({
      result: { ran: { outcome: "false", sent: false }, problem: "The email couldn't be sent." },
    });
  });

  it("emails through Postmark from any process, such as the CLI's own", async () => {
    await stores.alerts.create(LOW);
    const email = { postmarkToken: "token", from: "Dipper <sign-in@example.com>" };
    config = { ...config, auth: { secret: "s".repeat(32), databaseUrl: "postgres://db", email } };
    ordersAre(3);
    const { fetch } = globalThis;
    const isPostmark = (url: unknown) => url === "https://api.postmarkapp.com/email";
    // The fake Cube still answers over HTTP.
    const post = spyOn(globalThis, "fetch").mockImplementation(
      async (...args: Parameters<typeof fetch>) =>
        isPostmark(args[0]) ? new Response("{}") : fetch(...args),
    );
    try {
      expect(await run("sam@acme.com", { mail: undefined })).toMatchObject({
        result: { ran: { sent: true }, problem: null },
      });
      const sent = post.mock.calls.filter(([url]) => isPostmark(url));
      expect(sent).toHaveLength(1);
      expect(sent[0]?.[1]?.body).toContain('"To":"sam@acme.com"');
    } finally {
      post.mockRestore();
    }
  });

  it("shows a developer that it ran and not what it found", async () => {
    await stores.alerts.create(LOW);
    ordersAre(3);
    expect(await run("omar@acme.com")).toMatchObject({
      ok: true,
      result: { ran: { outcome: "true", row: null, sent: true } },
    });
  });

  it("isn't there for anyone else, and an admin is told who can", async () => {
    await stores.alerts.create(LOW);
    expect(await run("li@acme.com")).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await run("nia@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(fake.queries).toEqual([]);
  });
});
