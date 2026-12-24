// load.cadence.set and load.time.set on a Dagster that is slow, behind, or lists a table that
// inherits its connection's schedule.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { Load, LoadRunner, LoadSchedule } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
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
