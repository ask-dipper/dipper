// The scheduled passes over stores in memory: what each does without the web server, what is kept
// and logged of it, and that two processes never make the same one at once.
import { beforeEach, describe, expect, it, setSystemTime, spyOn, afterEach } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { clientRepoWith } from "../test/client-repo.ts";
import { testContext } from "../test/context.ts";
import { answer } from "../test/result.ts";
import { startDueChecks } from "../routines/checks/task.ts";
import { drain } from "../jobs/run.ts";
import { lineOf, newJob, type Job } from "../jobs/schema.ts";
import { alertDelivery } from "../routines/checks/deliver.ts";
import { addCheckRun, alertRoutine } from "../routines/scenario.ts";
import type { Config } from "../config.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import { runCommand } from "../registry.ts";
import type { SendMail } from "../email.ts";
import { RoutineRun } from "../routines/schema.ts";
import { commandStoresOf, type OpenStores } from "../store-types.ts";
import { memoryStores } from "../stores.ts";
import { fakeCube } from "../test/fake-cube.ts";
import type { UsageEvent } from "../usage/events.ts";
import { jobsOf } from "./jobs.ts";
import { checkParts } from "./checks.ts";
import { openSchedule } from "./open.ts";
import { PASS_ANSWERS, playPasses } from "../schedule/pass-scenario.ts";
import { memoryPasses } from "../schedule/pass-store.ts";
import type { ScheduleServices } from "./setting.ts";

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
  cube.members.set("finance", [{ name: "orders.count", kind: "measure", type: "number" }]);
});

const opaque: unknown = expect.any(String);
const CLIENT = "timezone: America/New_York\nweek_start: monday\n";
const NOW = new Date("2026-11-18T14:00:30.000Z");
const LOW = alertRoutine("low", "sam@acme.com", "2026-11-18T13:30:00.000Z", {
  name: "Orders are low",
  schedule: "0 * * * *",
});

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
  const memory = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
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

it("keeps leases and passes in memory", async () => {
  expect(await playPasses(memoryPasses())).toEqual(PASS_ANSWERS);
});

describe("work that waits", () => {
  const SAM = "sam@acme.com";
  const contextOf = (access: string, email: string): Context =>
    testContext({
      ...commandStoresOf(stores),
      ...{ repoDir: config.repoDir, cube: config.cube, person: findPerson(access, email) },
    });
  /** Takes Sam off the list, and gives what it said before. */
  async function samLeaves(): Promise<string> {
    const listed = await readAccessFile(config.repoDir);
    await writeFile(
      join(config.repoDir, "access.yaml"),
      listed.replace(/^.*sam@acme.com.*\n/mu, ""),
    );
    return listed;
  }

  /** A check of Sam's routine that is due. */
  async function dueCheck(): Promise<void> {
    await stores.routines.create(LOW);
    const about = { id: "r_due", kind: "command:routine.check", origin: "routine:low" } as const;
    const at = NOW.toISOString();
    const job = newJob({ ...about, person: SAM, input: { routine: "low", at } }, at);
    await stores.work.add(job, lineOf(job, "started", at));
  }

  it("is done by the server's own loop, which stops with it", async () => {
    await dueCheck();
    ordersAre(3);
    const loop = open().startWork();
    while ((await stores.work.read("r_due"))?.status !== "done") {
      await Bun.sleep(5);
    }
    await loop.stop(1000);
    expect(reported).toEqual([]);
  });

  it("fails and says why when its person has lost access, and isn't done later", async () => {
    await dueCheck();
    const listed = await samLeaves();
    await open().run("work");
    const why = "sam@acme.com no longer has access to this Dipper, so it didn't run.";
    expect(await stores.work.read("r_due")).toMatchObject({ status: "failed", error: why });
    await writeFile(join(config.repoDir, "access.yaml"), listed);
    await open().run("work");
    expect(fake.queries).toEqual([]);
    expect(await runCommand("run.get", { run: "r_due" }, contextOf(listed, SAM))).toMatchObject({
      ok: true,
      result: { state: "failed", error: why },
    });
  });

  it("of a routine cut off during its change isn't done again, and its owner is told", async () => {
    const task = { name: "command:app.pin", input: { app: "sales" } };
    await stores.routines.create({ ...LOW, check: null, task });
    const at = NOW.toISOString();
    const about = { id: "r_cut", kind: "command:routine.task", origin: "routine:low" } as const;
    const job = newJob({ ...about, person: SAM, input: { routine: "low", at } }, at);
    const lease = new Date(NOW.getTime() - 1000).toISOString();
    const cut = { ...job, status: "running", holder: "gone", lease, changing: true } as const;
    await stores.work.add(cut, lineOf(job, "started", at));
    await open().run("work");
    await open().run("work");
    expect(await stores.work.read("r_cut")).toMatchObject({ status: "unknown" });
    const why =
      "Dipper stopped partway. The change may or may not have happened. Check before trying again.";
    expect(await stores.routines.runs("low", { limit: 5 })).toMatchObject([
      { outcome: "failed", error: why },
    ]);
    expect(await stores.routines.get("low")).toMatchObject({ state: "paused" });
    expect(await stores.inbox.list(SAM)).toHaveLength(1);
    const lines = await stores.work.lines("r_cut");
    expect(lines.map(({ what }) => what)).toEqual(["started", "unknown"]);
  });

  it("is stopped by any admin, who sees no more than whose it is and how it stands", async () => {
    await dueCheck();
    const listed = await readAccessFile(config.repoDir);
    // Nia is an admin without the developer role.
    const nia = contextOf(listed, "nia@acme.com");
    expect(await runCommand("run.cancel", { run: "a-dagster-run" }, nia)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    const li = contextOf(listed, "li@acme.com");
    expect(await runCommand("run.cancel", { run: "r_due" }, li)).toMatchObject({ ok: false });
    const reply = await runCommand("run.cancel", { run: "r_due" }, nia);
    expect(reply).toMatchObject({ ok: true, result: { run: { state: "cancelled", person: SAM } } });
    expect(reply).not.toHaveProperty("result.run.result");
  });
});

describe("a timer's pass", () => {
  it.each([LOW.schedule, "nonsense"])(
    "records work before sending a scheduled alert or pause notice (%s)",
    async (schedule) => {
      await stores.routines.create({ ...LOW, schedule });
      if (schedule === LOW.schedule) {
        ordersAre(3);
      }
      const atDelivery: (readonly Job[])[] = [];
      const timer = open({
        mail: async () => {
          atDelivery.push(await stores.work.newest(["routine:low"], 5));
        },
      });
      await timer.onTimer("checks", turn);
      expect(atDelivery).toMatchObject([[{ status: "running", person: LOW.owner }]]);
      const result = schedule === LOW.schedule ? { run: { sent: true } } : { stopped: opaque };
      expect(await stores.work.newest(["routine:low"], 5)).toMatchObject([
        { status: "done", result },
      ]);
    },
  );

  it("retries a failed pause without overlapping attempts or repeating the notice", async () => {
    await stores.routines.create({ ...LOW, schedule: "nonsense" });
    const report = (): never => {
      throw new Error("Unexpected pass failure");
    };
    const mail: SendMail = async (message) => {
      mails.push(message);
      return Promise.resolve();
    };
    const setting = { config, stores, services: { report, mail } };
    const jobs = jobsOf(setting, turn.now);
    const parts = checkParts(setting, report);
    const pass = async (minute: number): Promise<void> => {
      setSystemTime(new Date(NOW.getTime() + minute * 60_000));
      await startDueChecks({ jobs, parts });
      await drain(jobs);
    };
    const write = spyOn(stores.routines, "setState").mockRejectedValue(new Error("Unavailable"));
    for (let minute = 0; minute < 5; minute += 1) {
      await pass(minute);
    }
    write.mockRestore();
    expect(await stores.work.newest(["routine:low"], 5)).toMatchObject([{ status: "failed" }]);
    expect(mails).toHaveLength(0);
    await pass(5);
    await pass(6);
    expect(await stores.work.newest(["routine:low"], 5)).toMatchObject([
      { status: "done" },
      { status: "failed" },
    ]);
    expect(await stores.routines.get("low")).toMatchObject({ state: "paused" });
    expect(mails).toHaveLength(1);
  });

  it("runs a due alert as its owner, emails it, and is recorded as Dipper's own call", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    const schedule = open();
    expect(await schedule.onTimer("checks", turn)).toEqual({
      pass: "checks",
      acted: 1,
      errors: [],
    });
    expect(reported).toEqual([]);
    expect(mails).toMatchObject([{ to: "sam@acme.com" }]);
    expect(events).toMatchObject([
      {
        command: "schedule.run",
        person: "dipper",
        surface: "schedule",
        app: null,
        ok: true,
        activity: {
          trigger: "schedule",
          executor: "scheduler",
          initiator: null,
          attemptId: opaque,
          rootId: opaque,
        },
      },
    ]);
  });

  it("records no usage when nothing was due, and still keeps that it ran", async () => {
    const schedule = open();
    await schedule.onTimer("checks", turn);
    expect(events).toEqual([]);
    const { passes } = await schedule.status();
    expect(passes[0]).toMatchObject({
      pass: "checks",
      lastStartedAt: NOW.toISOString(),
      lastActedAt: null,
      lastError: null,
      next: "2026-11-18T14:01:30.000Z",
      late: false,
    });
  });

  it("deletes old runs with no AI model set", async () => {
    await stores.routines.create(LOW);
    const old = { outcome: "false", row: null, asOf: null, error: null, sent: false } as const;
    await addCheckRun(stores.work, "low", { at: "2026-08-01T00:00:00.000Z", ...old });
    expect(await open().onTimer("retention", turn)).toMatchObject({ acted: 1 });
    expect(await stores.routines.runs("low", { limit: 10 })).toEqual([]);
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
      { f0: { __typename: "Runs", results: [] } },
    ];
    // The pass finds no build. By the time the command holds the repo's lock, there is one.
    const build = { ...trim, runId: "build", jobName: "dbt_build" };
    for (const data of [runs(trim), runs(), ...read, ...read, runs(build)]) {
      dagster.replies.push({ body: { data } });
    }
    config = { ...config, dagsterUrl: dagster.url };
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
    const reply = await runCommand("schedule.run", { pass: "summaries" }, as(open()));
    expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    const { passes } = await open().status();
    expect(
      passes.filter(({ unavailable }) => unavailable !== null).map(({ pass }) => pass),
    ).toEqual(["summaries", "home_mirror", "trim_builds"]);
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

it("says a pass is late when no server makes it", async () => {
  const schedule = open();
  await schedule.onTimer("retention", turn);
  setSystemTime(new Date(NOW.getTime() + 4 * 60_000));
  const { passes, email, aiModel } = await schedule.status();
  expect(passes.find(({ pass }) => pass === "retention")?.late).toBe(true);
  // One this process can't make isn't late. Its reason says what to do.
  expect(passes.find(({ pass }) => pass === "summaries")?.late).toBe(false);
  expect({ email, aiModel }).toEqual({ email: true, aiModel: false });
});

describe("routine.run of an alert", () => {
  const TOLD = { outcome: "ran", check: { triggered: true, sent: true } };
  const run = async (email: string, services: Partial<ScheduleServices> = {}) =>
    runCommand(
      "routine.run",
      { id: "low" },
      { ...fake.as(email, config.repoDir), ...stores, schedule: open(services) },
    );

  it("goes on to its own work, and only when the check is true", async () => {
    const task = { name: "command:connection.list", input: {} };
    await stores.routines.create({ ...LOW, task });
    ordersAre(50);
    const quiet = await run(LOW.owner);
    expect(quiet).toMatchObject({ result: { checked: { check: { triggered: false } } } });
    const worked = async () => stores.routines.runs("low", { limit: 10, workOnly: true });
    expect(await worked()).toEqual([]);
    setSystemTime(new Date(NOW.getTime() + 1000));
    ordersAre(3);
    expect(await run(LOW.owner)).toMatchObject({ ok: true, result: { checked: TOLD } });
    expect(await worked()).toHaveLength(1);
    // The minute's look sees the same true check, and starts nothing more for it.
    await open().run("routines");
    expect(await worked()).toHaveLength(1);
    // What its task reports is the message.
    expect(mails).toEqual([]);
  });

  it("keeps the run and emails the owner again though they were already told", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    ordersAre(3);
    for (const second of [0, 1]) {
      setSystemTime(new Date(NOW.getTime() + second * 1000));
      expect(await run("sam@acme.com")).toMatchObject({
        ok: true,
        result: { id: "low", status: "finished", checked: TOLD },
      });
    }
    expect(mails).toHaveLength(2);
    expect(await stores.routines.runs("low", { limit: 10 })).toHaveLength(2);
  });

  it("runs a paused alert and leaves it paused", async () => {
    await stores.routines.create({ ...LOW, state: "paused" });
    ordersAre(3);
    expect(await run("sam@acme.com")).toMatchObject({ result: { checked: TOLD } });
    expect(await stores.routines.get("low")).toMatchObject({ state: "paused" });
  });

  it("delivers to one inbox thread even without an email service or a model", async () => {
    await stores.routines.create({ ...LOW, check: { ...LOW.check, channel: "both" } });
    for (const count of [3, 5]) {
      ordersAre(count);
      expect(await run("sam@acme.com", { mail: undefined })).toMatchObject({
        result: { checked: TOLD },
      });
    }
    const inbox = await stores.inbox.list(LOW.owner);
    expect(inbox).toMatchObject([{ source: "alert", subject: LOW.name, unread: true }]);
    const thread = await stores.inbox.get(LOW.owner, inbox[0]?.id ?? "");
    expect(thread?.messages).toHaveLength(2);
    expect(thread?.messages[1]?.text).toContain("5");
    expect(mails).toHaveLength(0);
  });

  it("says which of its two channels an alert missed, and doesn't send it again", async () => {
    await stores.routines.create({ ...LOW, check: { ...LOW.check, channel: "both" } });
    const mail = async () => Promise.reject(new Error("Postmark refused it"));
    ordersAre(3);
    await open({ mail }).run("checks");
    const [first] = await stores.routines.runs("low", { limit: 1 });
    const missed = "It's in Inbox, but the email couldn't be sent.";
    expect(first?.check).toMatchObject({ sent: true, unsent: missed });
    expect(reported).toHaveLength(1);
    // The owner was told, so the next check that is still true sends nothing.
    setSystemTime(new Date(NOW.getTime() + 60 * 60_000));
    ordersAre(3);
    await open().run("checks");
    expect(mails).toHaveLength(0);

    ordersAre(3);
    expect(await run("sam@acme.com", { mail: undefined })).toMatchObject({
      result: {
        checked: TOLD,
        problem: "It's in Inbox, but not in email, which isn't set up for this Dipper.",
      },
    });
    ordersAre(3);
    const down = spyOn(stores.inbox, "get").mockRejectedValue(new Error("Inbox is down"));
    try {
      expect(await run("sam@acme.com")).toMatchObject({
        result: { checked: TOLD, problem: "It went by email, but couldn't be added to Inbox." },
      });
    } finally {
      down.mockRestore();
    }
  });

  it("keeps the alert in Inbox when the conversation store is unavailable", async () => {
    await stores.routines.create({ ...LOW, check: { ...LOW.check, channel: "inbox" } });
    ordersAre(3);
    const agent = async () => Promise.reject(new Error("Chat unavailable"));
    const reply = await run(LOW.owner, { agent });
    expect(reply).toMatchObject({ result: { checked: TOLD } });
    expect(await stores.inbox.list(LOW.owner)).toMatchObject([{ source: "alert", unread: true }]);
    expect(mails).toHaveLength(0);
    expect(reported).toHaveLength(1);
  });

  it("says when there is no email to send on", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    const unsent =
      "Email isn't set up for this Dipper, so nothing was sent. Choose Inbox, or ask whoever hosts Dipper to set email up.";
    const reply = await run("sam@acme.com", { mail: undefined });
    expect(reply).toMatchObject({
      result: { checked: { check: { sent: false } }, problem: unsent },
    });
  });

  it("keeps why a scheduled alert that came true told nobody, for its owner to read", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    const mail = async () => Promise.reject(new Error("Postmark refused sam@acme.com"));
    await open({ mail }).run("checks");
    const runs = async () =>
      runCommand(
        "routine.runs",
        { id: "low" },
        { ...fake.as("sam@acme.com", config.repoDir), ...stores },
      );
    const why = "The email couldn't be sent. It tries again the next time the check is true.";
    expect(await runs()).toMatchObject({
      result: [{ outcome: "ran", check: { triggered: true, sent: false, unsent: why } }],
    });
    // The next true check sends it, and has nothing to explain.
    setSystemTime(new Date(NOW.getTime() + 60 * 60_000));
    ordersAre(3);
    await open().run("checks");
    expect(mails).toHaveLength(1);
    const [newest] = answer(Type.Array(RoutineRun), await runs());
    expect(newest?.check).toMatchObject({ sent: true });
    expect(newest?.check?.unsent).toBeUndefined();
  });

  it("promises another try only for a true check, the one message Dipper sends again", async () => {
    await stores.routines.create({
      ...LOW,
      check: { ...LOW.check, options: { notifyWhenClear: true } },
    });
    ordersAre(3);
    ordersAre(50);
    const mail = async () => Promise.reject(new Error("Postmark refused it"));
    const [fired, cleared] = [
      await run("sam@acme.com", { mail }),
      await run("sam@acme.com", { mail }),
    ];
    expect(fired).toMatchObject({
      result: {
        checked: { check: { triggered: true, sent: false } },
        problem: "The email couldn't be sent. It tries again the next time the check is true.",
      },
    });
    expect(cleared).toMatchObject({
      result: {
        checked: { check: { triggered: false, sent: false } },
        problem: "The email couldn't be sent.",
      },
    });
  });

  it("emails through Postmark from any process, such as the CLI's own", async () => {
    await stores.routines.create(LOW);
    const email = { postmarkToken: "token", from: "Dipper <sign-in@example.com>" };
    config = { ...config, auth: { secret: "s".repeat(32), email } };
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
        result: { checked: TOLD },
      });
      const sent = post.mock.calls.filter(([url]) => isPostmark(url));
      expect(sent).toHaveLength(1);
      expect(sent[0]?.[1]?.body).toContain('"To":"sam@acme.com"');
    } finally {
      post.mockRestore();
    }
  });

  it("shows a developer that it ran and not what it found", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    expect(await run("omar@acme.com")).toMatchObject({
      ok: true,
      result: { checked: { outcome: "ran", check: { triggered: true, row: null, sent: true } } },
    });
    // The log says who asked, and the row is still only its owner's.
    const [kept] = await stores.work.newest(["routine:low"], 1);
    const [started] = await stores.work.lines(kept?.id ?? "");
    expect(started).toMatchObject({ via: "clock", because: "omar@acme.com asked for it." });
    const omar = { ...fake.as("omar@acme.com", config.repoDir), ...stores };
    expect(await runCommand("run.get", { run: kept?.id }, omar)).toMatchObject({ ok: false });
  });

  it("takes turns, so a second one never sends what the first is sending", async () => {
    await stores.routines.create(LOW);
    ordersAre(3);
    ordersAre(3);
    const both = await Promise.all([run("sam@acme.com"), run("sam@acme.com")]);
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    expect(mails).toHaveLength(1);
  });

  it("isn't there for anyone else, and an admin is told who can", async () => {
    await stores.routines.create(LOW);
    expect(await run("li@acme.com")).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await run("nia@acme.com")).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(fake.queries).toEqual([]);
  });
});

it("shows stored notices during a chat outage and catches up the same alert conversation on recovery", async () => {
  const notices: string[] = [];
  const conversations: (string | undefined)[] = [];
  const sent: string[] = [];
  let online = true;
  const { id, owner, name, state, check: kept } = LOW;
  const alert = { id, owner, name, state, note: null, app: kept.app, channel: "inbox" as const };
  const deliver = alertDelivery(config, {
    inbox: stores.inbox,
    mail: undefined,
    sent: (kind) => sent.push(kind),
    report: (error) => {
      throw error;
    },
    conversations: async () =>
      Promise.resolve(
        online
          ? {
              notice: async (_owner, entry) => {
                conversations.push(entry.conversation);
                notices.push(entry.text);
                return Promise.resolve("one");
              },
            }
          : undefined,
      ),
  });
  const check = { alert, check: "withheld" as const, asOf: null };
  await deliver({ ...check, kind: "triggered" }, { at: NOW, run: "r_1" });
  online = false;
  const second = { at: NOW, run: "r_2" };
  await deliver({ ...check, kind: "cleared" }, second);
  const [row] = await stores.inbox.list(alert.owner);
  expect(row?.conversation).toBeUndefined();
  expect(row?.preview).toContain("back to normal");
  online = true;
  await deliver({ ...check, kind: "triggered" }, { at: NOW, run: "r_3" });
  expect(notices).toHaveLength(3);
  expect(conversations).toEqual([undefined, "one", "one"]);
  expect(sent).toEqual(["triggered", "cleared", "triggered"]);
  expect(notices[1]).toContain("back to normal");
  expect(await stores.inbox.list(alert.owner)).toMatchObject([{ conversation: "one" }]);

  // Runs done again leave one message each, and the chat's copy settles one that waited for it.
  online = false;
  const third = { at: NOW, run: "r_4" };
  await deliver({ ...check, kind: "cleared" }, third);
  await deliver({ ...check, kind: "cleared" }, third);
  await stores.inbox.mark(alert.owner, { id: `alert-${id}`, unread: false });
  online = true;
  await deliver({ ...check, kind: "cleared" }, second);
  const saved = await stores.inbox.get(alert.owner, `alert-${id}`);
  expect(saved?.messages.map((message) => message.id)).toEqual(["r_1", "r_2", "r_3", "r_4"]);
  expect(saved?.messages.map((message) => "pendingNotice" in message)).toEqual([
    ...[false, false, false, true],
  ]);
  await deliver({ ...check, kind: "cleared" }, third);
  const caughtUp = await stores.inbox.get(alert.owner, `alert-${id}`);
  expect(caughtUp?.messages).toHaveLength(4);
  expect(caughtUp?.messages.at(-1)?.pendingNotice).toBeUndefined();
});
