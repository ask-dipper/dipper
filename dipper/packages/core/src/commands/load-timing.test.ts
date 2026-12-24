// load.cadence.set and load.time.set on a Dagster that is slow, behind, or lists a table that
// inherits its connection's schedule.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadRunner, LoadSchedule } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { clientBlocks } from "../sources/client-yaml.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";
import { clientRepoWith, contextIn, logOf } from "./client-repo.ts";

const cube = fakeCube();
const TIMED_OUT = "Dagster didn't answer within 60 seconds.";
const unexpected = (): never => {
  throw new Error("Unexpected Dagster call");
};

interface Setup {
  readonly yaml: string;
  readonly load: string;
  readonly schedule: Partial<LoadSchedule>;
  /** What each reload does before the load is read again. */
  readonly reload: (schedule: LoadSchedule, signal: AbortSignal | undefined) => void;
  readonly signal?: AbortSignal;
}

async function setUp({ yaml, load: name, schedule, reload, signal }: Setup) {
  const repoDir = await clientRepoWith("client.yaml", yaml, true);
  const listed: LoadSchedule = {
    name: "refresh",
    title: "Keep up to date",
    on: true,
    when: "Daily at 6:00 AM",
    cron: "0 6 * * *",
    ...schedule,
  };
  const load: Load = { name, title: name, location: "acme", settings: [], schedules: [listed] };
  const reloads: (AbortSignal | undefined)[] = [];
  const loads: LoadRunner = {
    list: async () => Promise.resolve([load]),
    locations: unexpected,
    start: unexpected,
    switchSchedule: unexpected,
    reload: async ({ settled }, asked) => {
      reloads.push(asked);
      reload(listed, asked);
      return Promise.resolve(
        settled([load]) ? { ok: true, load } : { ok: false, reason: "The schedule is as it was." },
      );
    },
  };
  const context: Context = {
    ...contextIn(repoDir, "omar@acme.com", cube.cube),
    loads,
    ...(signal === undefined ? {} : { signal }),
  };
  const saved = async () => readFile(join(repoDir, "client.yaml"), "utf8");
  return { context, reloads, saved };
}

const orders = (at: string) =>
  `sources:\n  orders:\n    schedule:\n      refresh: daily\n      at: "${at}"\n`;
const ORDERS = {
  load: "orders_load",
  schedule: {
    cadence: {
      setting: "sources.orders.schedule.refresh",
      timeSetting: "sources.orders.schedule.at",
      allowed: ["hourly", "daily", "weekly"],
    },
  },
};
const AT_SEVEN = { load: "orders_load", schedule: "refresh", at: "07:00" };

it("puts client.yaml back when the reload times out, and says so", async () => {
  let asked = 0;
  const { context, saved } = await setUp({
    ...ORDERS,
    yaml: orders("06:00"),
    reload: () => {
      asked += 1;
      if (asked === 1) {
        throw new CommandError("upstream", TIMED_OUT);
      }
    },
  });
  expect(await runCommand("load.time.set", AT_SEVEN, context)).toMatchObject({
    ok: false,
    error: {
      code: "upstream",
      message: `Dagster couldn't load orders_load at 07:00. ${TIMED_OUT}\nDipper put back 06:00 in client.yaml. Dagster reloaded the restored configuration.`,
    },
  });
  expect(await saved()).toBe(orders("06:00"));
  expect((await logOf(context.repoDir)).slice(0, 2)).toEqual([
    "omar@acme.com: Put back orders_load at 06:00",
    "omar@acme.com: Run orders_load at 07:00",
  ]);
});

it("puts client.yaml back when the caller stops waiting for the reload", async () => {
  const caller = new AbortController();
  const { context, reloads, saved } = await setUp({
    ...ORDERS,
    yaml: orders("06:00"),
    signal: caller.signal,
    reload: (_, signal) => {
      caller.abort();
      if (signal?.aborted === true) {
        throw new CommandError("upstream", "The caller stopped waiting.");
      }
    },
  });
  expect(await runCommand("load.time.set", AT_SEVEN, context)).toMatchObject({
    ok: false,
    error: { message: matching(/Dagster reloaded the restored configuration\.$/u) },
  });
  expect(await saved()).toBe(orders("06:00"));
  expect(reloads).toEqual([caller.signal, undefined]);
});

it("reloads for a time client.yaml holds but Dagster doesn't run yet", async () => {
  const { context, reloads } = await setUp({
    ...ORDERS,
    yaml: orders("07:00"),
    reload: (schedule) => {
      schedule.cron = "0 7 * * *";
    },
  });
  for (let call = 0; call < 2; call += 1) {
    expect(await runCommand("load.time.set", AT_SEVEN, context)).toMatchObject({
      ok: true,
      result: { load: { schedules: [{ cron: "0 7 * * *" }] } },
    });
  }
  expect(reloads).toHaveLength(1);
});

it("fails when Dagster still runs the old time after that reload", async () => {
  const { context, saved } = await setUp({
    ...ORDERS,
    yaml: orders("07:00"),
    reload: () => undefined,
  });
  expect(await runCommand("load.time.set", AT_SEVEN, context)).toMatchObject({
    ok: false,
    error: { code: "upstream", message: matching(/orders_load at 07:00/u) },
  });
  expect(await saved()).toBe(orders("07:00"));
});

const INHERITS = (schedule: string) =>
  `sources:\n  bigquery:\n    vendor:\n      schedule: # For every table.\n${schedule}      tables:\n        orders:\n          primary_key: id\n        items:\n          primary_key: id\n`;
const AUDITED = INHERITS(
  `        refresh: daily\n        at: "05:00"\n        audits:\n          weekly:\n            at: "03:00"\n            calendar: { pauseUntil: "2026-12-01T00:00:00Z" }\n`,
);
const TABLE = "bigquery_vendor_orders_load";
const REFRESH: Partial<LoadSchedule> = {
  cadence: {
    setting: "sources.bigquery.vendor.schedule.refresh",
    timeSetting: "sources.bigquery.vendor.schedule.at",
    allowed: ["every_30_minutes", "hourly", "daily", "weekly"],
  },
};
const own = (text: string): unknown =>
  clientBlocks(text).value(["sources", "bigquery", "vendor", "tables", "orders", "schedule"]);

it("keeps a table's inherited audits when it gets its own cadence, but not the time", async () => {
  const { context, saved } = await setUp({
    yaml: AUDITED,
    load: TABLE,
    schedule: REFRESH,
    reload: (schedule) => {
      schedule.cron = "*/30 * * * *";
    },
  });
  const input = { load: TABLE, schedule: "refresh", cadence: "every_30_minutes" };
  expect(await runCommand("load.cadence.set", input, context)).toMatchObject({ ok: true });
  expect(own(await saved())).toEqual({
    refresh: "every_30_minutes",
    audits: { weekly: { at: "03:00", calendar: { pauseUntil: "2026-12-01T00:00:00Z" } } },
  });
  expect(await saved()).toContain("schedule: # For every table.\n        refresh: daily\n");
});

it("answers for a cadence a table with no settings of its own already has", async () => {
  const yaml = AUDITED.replace("        orders:\n          primary_key: id\n", "        orders:\n");
  const { context, reloads, saved } = await setUp({
    yaml,
    load: TABLE,
    schedule: REFRESH,
    reload: unexpected,
  });
  const input = { load: TABLE, schedule: "refresh", cadence: "daily" };
  expect(await runCommand("load.cadence.set", input, context)).toMatchObject({
    ok: true,
    result: { change: { from: "daily", to: "daily" } },
  });
  expect(reloads).toEqual([]);
  expect(await saved()).toBe(yaml);
});

it("drops an inherited daily audit a daily cadence can't have, unless its timing is custom", async () => {
  const daily = (audit: string) =>
    INHERITS(`        refresh: hourly\n        audits:\n          daily: ${audit}\n`);
  const input = { load: TABLE, schedule: "refresh", cadence: "daily" };
  const table = { load: TABLE, schedule: { ...REFRESH, cron: "0 * * * *" } };
  const plain = await setUp({
    ...table,
    yaml: daily(`{ at: "03:00" }`),
    reload: (schedule) => {
      schedule.cron = "0 6 * * *";
    },
  });
  expect(await runCommand("load.cadence.set", input, plain.context)).toMatchObject({ ok: true });
  expect(own(await plain.saved())).toEqual({ refresh: "daily" });

  const yaml = daily(`{ calendar: { rules: [{ start: "08:00" }] } }`);
  const custom = await setUp({ ...table, yaml, reload: unexpected });
  expect(await runCommand("load.cadence.set", input, custom.context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: matching(/custom settings/u) },
  });
  expect(await custom.saved()).toBe(yaml);
});

it("keeps everything a table inherits when one of its times changes", async () => {
  const yaml = AUDITED.replace(/ +calendar: .*\n/u, "");
  const at = (schedule: LoadSchedule) => {
    schedule.cron = "0 7 * * *";
  };
  const refresh = await setUp({ yaml, load: TABLE, schedule: REFRESH, reload: at });
  const ask = { ...AT_SEVEN, load: TABLE };
  expect(await runCommand("load.time.set", ask, refresh.context)).toMatchObject({
    ok: true,
    result: { change: { from: "05:00" } },
  });
  expect(own(await refresh.saved())).toEqual({
    refresh: "daily",
    at: "07:00",
    audits: { weekly: { at: "03:00" } },
  });

  const timeSetting = "sources.bigquery.vendor.schedule.audits.weekly.at";
  const audit = await setUp({ yaml, load: TABLE, schedule: { timeSetting }, reload: at });
  expect(await runCommand("load.time.set", ask, audit.context)).toMatchObject({
    ok: true,
    result: { change: { from: "03:00" } },
  });
  expect(own(await audit.saved())).toEqual({
    refresh: "daily",
    at: "05:00",
    audits: { weekly: { at: "07:00" } },
  });
});
