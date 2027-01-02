// What a person hears from an alert over days of its life, however it is scheduled and stored: played
// through the passes a server makes, over a fake Cube.
import { afterEach, beforeEach, expect, it, setDefaultTimeout, setSystemTime } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readAccessFile } from "../../access/file.ts";
import { runCommand } from "../../registry.ts";
import { coverageReply } from "../../cube/fake.ts";
import { openSchedule } from "../../passes/open.ts";
import type { OpenStores } from "../../store-types.ts";
import { memoryStores } from "../../stores.ts";
import { clientRepoWith } from "../../test/client-repo.ts";
import { fakeCube } from "../../test/fake-cube.ts";
import { fakeRunner } from "../../test/routines.ts";
import type { RoutineRunner } from "../runner.ts";
import { NEW_DATA_SQL } from "./new-data.ts";
import { addCheckRun, alertRoutine } from "../scenario.ts";
import type { RoutineRun, StoredRoutine } from "../schema.ts";
import type { RoutineCheck } from "./schema.ts";

// Each check runs its SQL for real, so days of them take seconds.
setDefaultTimeout(30_000);

const HOUR = 3_600_000;
/** Midnight in New York, where the client is. */
const START = Date.parse("2026-11-18T05:00:00.000Z");
const OWNER = "sam@acme.com";
const orders = [{ name: "orders.count", kind: "measure", type: "number" } as const];

const fake = fakeCube((cube) => {
  cube.members.set("everyone", orders);
  cube.members.set("finance", orders);
  cube.cubeMeta.clear();
});

let stores: OpenStores;
beforeEach(() => {
  stores = memoryStores((error) => {
    throw error;
  });
});
afterEach(() => {
  setSystemTime();
});

interface Life {
  readonly alert: Partial<StoredRoutine> & Partial<Pick<RoutineCheck, "options" | "newData">>;
  readonly hours: number;
  /** How many orders there are in this hour, or undefined when Cube is down. */
  readonly orders: (hour: number) => number | undefined;
  /** How far the data went in this hour. Unset, nobody knows. */
  readonly until?: (hour: number) => string;
  /** Whether the server is up. */
  readonly up?: (hour: number) => boolean;
  readonly mailDown?: (hour: number) => boolean;
  readonly config?: string;
  /** The agent the server has. Unset, it starts no routine with a prompt. */
  readonly runner?: RoutineRunner;
  /** What someone does at the start of this hour. */
  readonly meanwhile?: (hour: number, repoDir: string) => Promise<void>;
}

const annotated = (members: string[]) => ({
  measures: Object.fromEntries(members.map((name) => [name, { title: name, type: "number" }])),
  dimensions: {},
  timeDimensions: {},
});

function replyTo(
  life: Life,
  hour: number,
): (query: unknown) => Record<string, unknown> | undefined {
  return (query) => {
    if (JSON.stringify(query).includes("coverage.source")) {
      return coverageReply({ shop: life.until?.(hour) ?? null });
    }
    const count = life.orders(hour);
    return count === undefined
      ? undefined
      : { annotation: annotated(["orders.count"]), data: [{ "orders.count": String(count) }] };
  };
}

const hourOf = (at: string | number): string => {
  const hour = Math.floor((new Date(at).getTime() - START) / HOUR);
  return `day ${String(Math.floor(hour / 24))} ${String(hour % 24).padStart(2, "0")}h`;
};

function lowAlert({ options = {}, newData, ...over }: Life["alert"], at: string): StoredRoutine {
  const low = alertRoutine("low", OWNER, at, { name: "Low", ...over });
  const onNewData = newData && { newData, sql: NEW_DATA_SQL };
  return { ...low, check: { ...low.check, options, ...onNewData } };
}

/** Plays it, and gives what was sent and what each run came to, oldest first. */
async function play(life: Life): Promise<{ sent: string[]; runs: string[]; state: unknown }> {
  const config = `timezone: America/New_York\nweek_start: monday\n${life.config ?? ""}`;
  const repoDir = await clientRepoWith("dipper.config.yaml", config, false);
  if (life.until !== undefined) {
    fake.cubeMeta.set("orders", { sources: ["shop"] });
    fake.cubeMeta.set("coverage", { report_coverage: true });
  }
  const at = new Date(START).toISOString();
  await stores.routines.create(lowAlert(life.alert, at));
  const sent: string[] = [];
  let hour = 0;
  const schedule = openSchedule({ repoDir, cube: fake.cube }, stores, {
    report: () => undefined,
    mail: async ({ subject }) => {
      if (life.mailDown?.(hour) === true) {
        throw new Error("The mail server is down.");
      }
      sent.push(`${hourOf(Date.now())} ${subject}`);
      return Promise.resolve();
    },
    ...(life.runner && { agent: async () => Promise.resolve({ routineRunner: life.runner }) }),
  });
  for (; hour < life.hours; hour += 1) {
    setSystemTime(new Date(START + hour * HOUR + 30_000));
    await life.meanwhile?.(hour, repoDir);
    fake.replies.length = 0;
    fake.replies.push(...Array.from({ length: 9 }, () => replyTo(life, hour)));
    if (life.up?.(hour) !== false) {
      // The second pass of the hour has nothing to do.
      await schedule.onTimer("checks", { now: () => new Date() });
      setSystemTime(new Date(START + hour * HOUR + 90_000));
      await schedule.onTimer("checks", { now: () => new Date() });
      await schedule.onTimer("routines", { now: () => new Date() });
      await schedule.onTimer("work", { now: () => new Date() });
    }
  }
  const runs = (await stores.routines.runs("low", { limit: 500 })).toReversed();
  const { state, pausedReason } = (await stores.routines.get("low")) ?? {};
  return { sent, runs: inSpans(runs), state: [state, pausedReason] };
}

/** The runs, with a row of the same answer as one span. */
function inSpans(runs: readonly RoutineRun[]): string[] {
  const spans: { from: string; what: string; count: number }[] = [];
  for (const { at, outcome, check } of runs) {
    const answer = String(check?.triggered ?? outcome);
    const what = `${answer}${check?.sent === true ? " sent" : ""}`;
    const last = spans.at(-1);
    if (last?.what === what) {
      last.count += 1;
    } else {
      spans.push({ from: hourOf(at), what, count: 1 });
    }
  }
  return spans.map(
    ({ from, what, count }) => `${from} ${what}${count > 1 ? ` x${String(count)}` : ""}`,
  );
}
const day = (hour: number): number => Math.floor(hour / 24);

const HOURLY = { schedule: "0 * * * *" };

it("sends when it turns true, again each day while it is, and once it clears", async () => {
  const options = { repeatEveryHours: 24, notifyWhenClear: true };
  const between = (hour: number) => (hour >= 10 && hour < 60 ? 3 : 50);
  expect(await play({ alert: { ...HOURLY, options }, hours: 72, orders: between }))
    .toMatchInlineSnapshot(`
    {
      "runs": [
        "day 0 01h false x9",
        "day 0 10h true sent",
        "day 0 11h true x23",
        "day 1 10h true sent",
        "day 1 11h true x23",
        "day 2 10h true sent",
        "day 2 11h true",
        "day 2 12h false sent",
        "day 2 13h false x11",
      ],
      "sent": [
        "day 0 10h Alert: Low",
        "day 1 10h Still true: Low",
        "day 2 10h Still true: Low",
        "day 2 12h Back to normal: Low",
      ],
      "state": [
        "active",
        null,
      ],
    }
  `);
});

it("tries a message that couldn't go out again, and expires only once it has", async () => {
  const life = {
    alert: { options: { expireAfterSending: true } },
    hours: 24 * 7,
    orders: (hour: number) => (day(hour) >= 2 ? 3 : 50),
    mailDown: (hour: number) => day(hour) < 4,
  };
  expect(await play(life)).toMatchInlineSnapshot(`
    {
      "runs": [
        "day 0 09h false x2",
        "day 2 09h true x2",
        "day 4 09h true sent",
      ],
      "sent": [
        "day 4 09h Alert: Low",
      ],
      "state": [
        "completed",
        null,
      ],
    }
  `);
});

it("holds what falls in the quiet period, and runs once after it", async () => {
  const config = 'alerts:\n  quiet: { start: "22:00", end: "06:00" }\n';
  const low = (hour: number) => (hour > 23 ? 3 : 50);
  expect(await play({ alert: HOURLY, hours: 32, orders: low, config })).toMatchInlineSnapshot(`
    {
      "runs": [
        "day 0 06h false x16",
        "day 1 06h true sent",
        "day 1 07h true",
      ],
      "sent": [
        "day 1 06h Alert: Low",
      ],
      "state": [
        "active",
        null,
      ],
    }
  `);
});

it("pauses without a word when its owner leaves", async () => {
  const meanwhile = async (hour: number, repoDir: string) => {
    if (hour === 24) {
      const listed = await readAccessFile(repoDir);
      await writeFile(join(repoDir, "access.yaml"), listed.replace(/^.*sam@acme.com.*\n/mu, ""));
    }
  };
  expect(await play({ alert: {}, hours: 24 * 4, orders: () => 3, meanwhile }))
    .toMatchInlineSnapshot(`
    {
      "runs": [
        "day 0 09h true sent",
      ],
      "sent": [
        "day 0 09h Alert: Low",
      ],
      "state": [
        "paused",
        "Its owner is no longer listed in access.yaml.",
      ],
    }
  `);
});

it("pauses at once and says why when its owner can no longer see what it reads", async () => {
  fake.members.set("everyone", []);
  const meanwhile = async (hour: number, repoDir: string) => {
    if (hour === 24) {
      const listed = await readAccessFile(repoDir);
      const moved = listed.replace(/(sam@acme.com.*groups: )\[finance\]/u, "$1[]");
      await writeFile(join(repoDir, "access.yaml"), moved);
    }
  };
  expect(await play({ alert: {}, hours: 24 * 4, orders: () => 3, meanwhile }))
    .toMatchInlineSnapshot(`
      {
        "runs": [
          "day 0 09h true sent",
        ],
        "sent": [
          "day 0 09h Alert: Low",
          "day 1 09h Alert paused: Low",
        ],
        "state": [
          "paused",
          "Its owner can no longer see what it reads. You can't query orders.count. It is hidden from your groups.",
        ],
      }
    `);
});

it("gives an alert its owner turned back on a fresh week before it pauses for failing", async () => {
  // Cube is down for days 0 to 7, which pauses it, then back except for one blip on day 10.
  const flaky = (hour: number) => (day(hour) <= 7 || day(hour) === 10 ? undefined : 50);
  let resumed: unknown;
  const meanwhile = async (hour: number, repoDir: string) => {
    if (hour === 24 * 9 + 12) {
      const sam = { ...fake.as(OWNER, repoDir), ...stores, now: () => new Date() };
      resumed = await runCommand("routine.resume", { id: "low" }, sam);
    }
  };
  const { state, sent } = await play({ alert: {}, hours: 24 * 12, orders: flaky, meanwhile });
  expect(resumed).toMatchObject({ ok: true });
  expect(sent).toEqual(["day 1 09h Alert not running: Low", "day 7 09h Alert paused: Low"]);
  expect(state).toEqual(["active", null]);
});

/** An hourly alert that tells its owner in Inbox and by email. */
async function createTellingBoth(): Promise<void> {
  const at = new Date(START).toISOString();
  const low = alertRoutine("low", OWNER, at, { name: "Low", ...HOURLY });
  await stores.routines.create({
    ...low,
    check: { ...low.check, channel: "both" },
  });
}
const inboxMessages = async () => (await stores.inbox.get(OWNER, "alert-low"))?.messages;

/** An agent that counts the turns it starts, and is off while `off` says so. */
function countingRunner(off: () => boolean = () => false) {
  const started: string[] = [];
  const inner = fakeRunner({
    off: async () => Promise.resolve(off() ? "Chat is off." : undefined),
  });
  const runner: RoutineRunner = {
    ...inner,
    start: async (routine, options) => {
      started.push(hourOf(Date.now()));
      return inner.start(routine, options);
    },
  };
  return { started, runner };
}

it("leaves one Inbox message when the database is away for a moment as its run is saved", async () => {
  // No crash and no restart: one save fails, and the job is tried again a second later.
  const { work } = stores;
  let mailed = false;
  let failures = 0;
  const change: typeof work.change = async (...asked) => {
    if (mailed && failures === 0) {
      failures += 1;
      // The pass waits for the run it started, so the clock has to go on for its next try.
      setTimeout(() => {
        setSystemTime(new Date(START + HOUR + 35_000));
      }, 20);
      throw new Error("The connection was lost.");
    }
    return work.change(...asked);
  };
  const repoDir = await clientRepoWith("dipper.config.yaml", "timezone: America/New_York\n", false);
  await createTellingBoth();
  const life: Life = { alert: HOURLY, hours: 2, orders: () => 3 };
  fake.replies.push(...Array.from({ length: 9 }, () => replyTo(life, 1)));
  const sent: string[] = [];
  const server = openSchedule(
    { repoDir, cube: fake.cube },
    { ...stores, work: { ...work, change } },
    {
      report: () => undefined,
      mail: async ({ subject }) => {
        sent.push(subject);
        mailed = true;
        return Promise.resolve();
      },
    },
  );
  const now = () => new Date();
  setSystemTime(new Date(START + HOUR + 30_000));
  await server.onTimer("checks", { now });
  expect(failures).toBe(1);
  expect(await inboxMessages()).toHaveLength(1);
  expect(sent).toEqual(["Alert: Low", "Alert: Low"]);
});

it("goes by the runs an alert already has when Dipper is updated", async () => {
  const none = { row: null, asOf: null } as const;
  const ago = (days: number) => new Date(START - days * 24 * HOUR).toISOString();
  const earlier = async (...runs: Parameters<typeof addCheckRun>[2][]) => {
    for (const run of runs) {
      await addCheckRun(stores.work, "low", run);
    }
  };
  const told = { ...none, at: ago(80), outcome: "true", error: null, sent: true } as const;
  const failed = { ...none, outcome: "failed", error: "Cube is down.", sent: false } as const;
  const { sent } = await play({
    ...{ alert: HOURLY, hours: 6, orders: (hour) => (hour < 4 ? undefined : 3) },
    meanwhile: async (hour) =>
      // Its owner changed it on day 0, after a week of failures, so it starts that count again.
      hour === 0 ? earlier(told, { ...failed, at: ago(9) }, { ...failed, at: ago(1) }) : undefined,
  });
  expect(sent).toEqual(["day 0 03h Alert not running: Low"]);
});

it("tells of each load of new data once, and never of what was there when it was made", async () => {
  // The data is loaded each day at 6 AM, and goes up to midnight.
  const loaded = (hour: number) => new Date(START + (day(hour - 6) - 1) * 24 * HOUR).toISOString();
  const alert = { ...HOURLY, newData: { since: loaded(0) } };
  expect(await play({ alert, hours: 60, orders: () => 50, until: loaded })).toMatchObject({
    runs: [
      "day 0 01h false",
      "day 0 02h skipped x4",
      "day 0 06h true sent",
      "day 0 07h skipped x23",
      "day 1 06h true sent",
      "day 1 07h skipped x23",
      "day 2 06h true sent",
      "day 2 07h skipped x5",
    ],
    sent: ["day 0 06h New data: Low", "day 1 06h New data: Low", "day 2 06h New data: Low"],
  });
});

it("starts a prompt's routine on new data, and not on the clock", async () => {
  const { started, runner } = countingRunner();
  const loaded = (hour: number) => new Date(START + (day(hour - 6) - 1) * 24 * HOUR).toISOString();
  const alert = { ...HOURLY, prompt: "Brief me.", newData: { since: loaded(0) } };
  await play({ alert, hours: 60, orders: () => 50, until: loaded, runner });
  expect(started).toEqual(["day 0 06h", "day 1 06h", "day 2 06h"]);
});
