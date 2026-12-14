import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn, logOf } from "./client-repo.ts";
import { parse } from "yaml";
import { cronAt } from "../loads/set-time.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SETTING = "sources.shopify_sessions.schedule.refresh";
const TIME = "sources.shopify_sessions.schedule.at";

const CLIENT_YAML = `version: 1
client: acme
sources:
  shopify_sessions:
    schedule:
      refresh: daily # once the day has settled
  shopify_orders:
    schedule: {refresh: hourly}
`;

const SESSIONS: Load = {
  name: "shopify_sessions_dlt_load",
  title: "Shopify sessions",
  location: "ingestion",
  settings: [],
  schedules: [
    {
      name: "shopify_sessions_refresh_schedule",
      title: "Keep up to date",
      when: "Daily at 6:11 AM",
      cron: "11 6 * * *",
      timeZone: "America/Los_Angeles",
      on: true,
      cadence: { setting: SETTING, allowed: ["hourly", "daily", "weekly"], timeSetting: TIME },
    },
    {
      name: "shopify_sessions_lookback_schedule",
      title: "Nightly catch-up",
      when: "Daily at 1:41 AM",
      cron: "41 1 * * *",
      on: true,
    },
  ],
};

const ORDERS: Load = {
  name: "shopify_orders_dlt_load",
  title: "Shopify orders",
  location: "ingestion",
  settings: [],
  schedules: [
    {
      name: "shopify_orders_refresh_schedule",
      title: "Keep up to date",
      when: "Every hour at :07",
      cron: "7 * * * *",
      on: true,
      cadence: {
        setting: "sources.shopify_orders.schedule.refresh",
        allowed: ["every_5_minutes", "hourly", "daily", "weekly"],
        timeSetting: "sources.shopify_orders.schedule.at",
      },
    },
  ],
};

function runner(reloads: Awaited<ReturnType<LoadRunner["reload"]>>[] = [{ ok: true }]) {
  const reload = vi.fn<LoadRunner["reload"]>();
  for (const each of reloads) {
    reload.mockResolvedValueOnce(each);
  }
  return {
    list: vi.fn<LoadRunner["list"]>().mockResolvedValue([SESSIONS, ORDERS]),
    locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload,
  };
}

async function setUp(email = "omar@acme.com", reloads?: Parameters<typeof runner>[0]) {
  const repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
  const loads = runner(reloads);
  const context = { ...contextIn(repoDir, email, CUBE), loads };
  const file = async () => readFile(join(repoDir, "client.yaml"), "utf8");
  return { repoDir, loads, context, file };
}

const input = (at: string, schedule = "shopify_sessions_refresh_schedule") => ({
  load: "shopify_sessions_dlt_load",
  schedule,
  at,
});

const TIMED = CLIENT_YAML.replace(
  "refresh: daily # once the day has settled\n",
  'refresh: daily # once the day has settled\n      at: "00:00"\n',
);

it("moves a daily or weekly cron line to a time of day", () => {
  expect(cronAt("11 6 * * *", "00:00")).toBe("0 0 * * *");
  expect(cronAt("20 6 * * 0", "18:05")).toBe("5 18 * * 0");
});

describe("load.time.set", () => {
  it.each([true, false])(
    "changes only an inheriting tab and restores inheritance if rejected (accepted: %s)",
    async (accepted) => {
      const { context, loads, file, repoDir } = await setUp(
        "omar@acme.com",
        accepted ? [{ ok: true }] : [{ ok: false, reason: "rejected" }, { ok: true }],
      );
      const original = {
        schedule: { refresh: "daily", at: "06:00" },
        tables: { first: { tab_id: 0 }, sibling: { tab_id: 1, schedule: { refresh: "weekly" } } },
      };
      const config = (connection: typeof original) => ({
        sources: { google_sheets: { catalog: connection } },
      });
      await writeFile(join(repoDir, "client.yaml"), JSON.stringify(config(original)));
      const name = "google_sheets_catalog_first_load";
      const path = "sources.google_sheets.catalog.schedule";
      const schedule = {
        name: "refresh",
        title: "Refresh",
        when: "Daily",
        cron: "0 6 * * *",
        on: false,
        cadence: {
          setting: `${path}.refresh`,
          timeSetting: `${path}.at`,
          allowed: ["daily", "weekly"],
        },
      };
      loads.list.mockResolvedValue([{ ...SESSIONS, name, schedules: [schedule] }]);
      const set = await runCommand(
        "load.time.set",
        { load: name, schedule: "refresh", at: "08:30" },
        context,
      );
      expect(set.ok).toBe(accepted);
      const changed = {
        ...original,
        tables: {
          ...original.tables,
          first: { tab_id: 0, schedule: { refresh: "daily", at: "08:30" } },
        },
      };
      expect(parse(await file())).toEqual(config(accepted ? changed : original));
    },
  );

  it("refuses a time when the local calendar already overrides the listed preset", async () => {
    const { context, loads, repoDir, file } = await setUp();
    const edited = CLIENT_YAML.replace(
      "      refresh: daily",
      "      calendar: {zone: UTC}\n      refresh: daily",
    );
    await writeFile(join(repoDir, "client.yaml"), edited);
    expect(await runCommand("load.time.set", input("06:15"), context)).toMatchObject({ ok: false });
    expect(await file()).toBe(edited);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("adds the time under the cadence, commits it as the person, and reloads until Dagster shows it", async () => {
    const { context, file, loads, repoDir } = await setUp();
    const set = await runCommand("load.time.set", input("00:00"), context);
    expect(set).toMatchObject({
      ok: true,
      result: {
        change: {
          setting: TIME,
          to: "00:00",
          before: "Daily at 6:11 AM",
          after: "Daily at 12:00 AM",
          timeZone: "America/Los_Angeles",
        },
      },
    });
    expect(await file()).toBe(TIMED);
    expect((await logOf(repoDir))[0]).toBe("omar@acme.com: Run shopify_sessions_dlt_load at 00:00");
    const [until] = loads.reload.mock.calls[0] ?? [];
    expect(until).toMatchObject({ location: "ingestion", only: SESSIONS.name });
    const moved = (cron: string) => [
      { ...SESSIONS, schedules: SESSIONS.schedules.map((each) => ({ ...each, cron })) },
    ];
    expect(until?.settled(moved("11 6 * * *"))).toBe(false);
    expect(until?.settled(moved("0 1 * * *"))).toBe(false);
    expect(until?.settled(moved("0 0 * * *"))).toBe(true);
  });

  it("shows the time client.yaml gives in load.list, and replaces it", async () => {
    const { context, file } = await setUp("omar@acme.com", [{ ok: true }, { ok: true }]);
    await runCommand("load.time.set", input("00:00"), context);
    const listed = await runCommand("load.list", {}, context);
    expect(listed).toMatchObject({
      ok: true,
      result: { loads: [{ schedules: [{ cadence: { current: "daily", at: "00:00" } }, {}] }, {}] },
    });
    const again = await runCommand("load.time.set", input("18:30"), context);
    expect(again).toMatchObject({ ok: true, result: { change: { from: "00:00", to: "18:30" } } });
    expect(await file()).toBe(TIMED.replace('"00:00"', '"18:30"'));
  });

  it("takes the time back out, and reloads again, when Dagster can't load it", async () => {
    const refused = { ok: false as const, reason: "ValueError: at is not a setting" };
    const { context, file, loads } = await setUp("omar@acme.com", [refused, { ok: true }]);
    const result = await runCommand("load.time.set", input("00:00"), context);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "upstream",
        message:
          "Dagster couldn't load shopify_sessions_dlt_load at 00:00. Dagster reported ValueError: at is not a setting\nDipper put back the time Pipelines picks in client.yaml. Dagster reloaded the restored configuration.",
      },
    });
    expect(await file()).toBe(CLIENT_YAML);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    const [restore] = loads.reload.mock.calls[1] ?? [];
    expect(restore).toMatchObject({ location: "ingestion", only: SESSIONS.name });
    expect(restore?.settled([SESSIONS])).toBe(true);
    expect(restore?.settled([ORDERS])).toBe(false);
    const changed = SESSIONS.schedules.map((each) => ({ ...each, cron: "0 0 * * *" }));
    expect(restore?.settled([{ ...SESSIONS, schedules: changed }])).toBe(false);
  });

  it.each([
    [
      "a schedule that runs faster than daily",
      { load: "shopify_orders_dlt_load", schedule: "shopify_orders_refresh_schedule", at: "00:00" },
      "invalid_input",
      "shopify_orders_dlt_load runs hourly, which has no time of day. Only a daily or weekly schedule takes one: load.cadence.set changes how often it runs.",
    ],
    [
      "a schedule Pipelines times itself",
      input("00:00", "shopify_sessions_lookback_schedule"),
      "invalid_input",
      "shopify_sessions_lookback_schedule runs at times Pipelines sets, so its time of day can't change here.",
    ],
  ] as const)("refuses %s, and writes nothing", async (_what, given, code, message) => {
    const { context, file, loads } = await setUp();
    expect(await runCommand("load.time.set", given, context)).toEqual({
      ok: false,
      error: { code, message },
    });
    expect(await file()).toBe(CLIENT_YAML);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses a time that isn't HH:MM", async () => {
    const { context } = await setUp();
    expect(await runCommand("load.time.set", input("6:30"), context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses someone who isn't a developer", async () => {
    const { context, file } = await setUp("sam@acme.com");
    expect(await runCommand("load.time.set", input("00:00"), context)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await file()).toBe(CLIENT_YAML);
  });
});

describe("load.cadence.set with a time of day", () => {
  it("takes the time out with a cadence faster than daily, and puts both back if refused", async () => {
    const { context, file } = await setUp("omar@acme.com", [
      { ok: false, reason: "no" },
      { ok: true },
    ]);
    await runCommand("load.time.set", input("00:00"), {
      ...context,
      loads: runner(),
    });
    expect(await file()).toBe(TIMED);
    const hourly = {
      load: "shopify_sessions_dlt_load",
      schedule: "shopify_sessions_refresh_schedule",
    };
    const refused = await runCommand("load.cadence.set", { ...hourly, cadence: "hourly" }, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await file()).toBe(TIMED);
    const { context: fresh, file: freshFile } = await setUp();
    await runCommand("load.time.set", input("00:00"), fresh);
    await runCommand(
      "load.cadence.set",
      { ...hourly, cadence: "hourly" },
      {
        ...fresh,
        loads: runner(),
      },
    );
    expect(await freshFile()).toBe(CLIENT_YAML.replace("refresh: daily", "refresh: hourly"));
    await runCommand(
      "load.cadence.set",
      { ...hourly, cadence: "weekly" },
      {
        ...fresh,
        loads: runner(),
      },
    );
    expect(await freshFile()).toBe(CLIENT_YAML.replace("refresh: daily", "refresh: weekly"));
  });
});

describe("load.time.set on audit schedules", () => {
  const DAILY_AUDIT_TIME = "sources.shopify_orders.schedule.audits.daily.at";

  function ordersWithAudit() {
    const audited: Load = {
      ...ORDERS,
      schedules: [
        ...ORDERS.schedules,
        {
          name: "shopify_orders_daily_audit_schedule",
          title: "Daily audit",
          role: "daily_audit",
          when: "Daily at 6:10 AM",
          cron: "10 6 * * *",
          timeZone: "America/New_York",
          on: true,
          timeSetting: DAILY_AUDIT_TIME,
        },
      ],
    };
    return audited;
  }

  it("writes audits.daily.at on an hourly load, exposes schedule.at, and rolls back if refused", async () => {
    const audited = ordersWithAudit();
    const loads = {
      list: vi.fn<LoadRunner["list"]>().mockResolvedValue([SESSIONS, audited]),
      locations: vi.fn<LoadRunner["locations"]>().mockResolvedValue(["ingestion"]),
      start: vi.fn<LoadRunner["start"]>(),
      switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
      reload: vi
        .fn<LoadRunner["reload"]>()
        .mockResolvedValueOnce({ ok: false, reason: "bad time" })
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: true }),
    };
    const repoDir = await clientRepoWith("client.yaml", CLIENT_YAML, true);
    const context = { ...contextIn(repoDir, "omar@acme.com", CUBE), loads };
    const ask = {
      load: "shopify_orders_dlt_load",
      schedule: "shopify_orders_daily_audit_schedule",
      at: "04:00",
    };

    const refused = await runCommand("load.time.set", ask, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await readFile(join(repoDir, "client.yaml"), "utf8")).toBe(CLIENT_YAML);

    const set = await runCommand("load.time.set", ask, context);
    expect(set).toMatchObject({
      ok: true,
      result: { change: { setting: DAILY_AUDIT_TIME, to: "04:00" } },
    });
    const updatedYaml = await readFile(join(repoDir, "client.yaml"), "utf8");
    expect(parse(updatedYaml)).toMatchObject({
      sources: {
        shopify_orders: { schedule: { refresh: "hourly", audits: { daily: { at: "04:00" } } } },
      },
    });

    const listed = await runCommand("load.list", {}, context);
    expect(listed).toMatchObject({
      ok: true,
      result: {
        loads: [
          {},
          {
            schedules: [{}, { name: "shopify_orders_daily_audit_schedule", at: "04:00" }],
          },
        ],
      },
    });
  });
});
