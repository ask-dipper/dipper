import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import { CommandError } from "../errors.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { withWriteLock } from "../repo/lock.ts";
import { clientRepoWith, contextIn, logOf } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SETTING = "sources.shopify_orders.schedule.refresh";

const CLIENT_YAML = `version: 1
client: acme
sources:
  shopify_orders:
    schedule:
      start: "2026-01-01T00:00:00Z"
      refresh: hourly # orders move all day
`;

const ORDERS: Load = {
  name: "shopify_orders_dlt_load",
  title: "Shopify orders",
  location: "ingestion",
  settings: [],
  schedules: [
    {
      name: "shopify_orders_refresh_schedule",
      title: "Refresh",
      when: "Every hour at :07",
      cron: "7 * * * *",
      on: true,
      cadence: { setting: SETTING, allowed: ["every_5_minutes", "hourly", "daily", "weekly"] },
    },
    {
      name: "shopify_orders_lookback_schedule",
      title: "Nightly catch-up",
      when: "Daily at 1:41 AM",
      cron: "41 1 * * *",
      on: true,
    },
  ],
};

function runner(reloads: Awaited<ReturnType<LoadRunner["reload"]>>[] = [{ ok: true }]) {
  const reload = vi.fn<LoadRunner["reload"]>();
  for (const each of reloads) {
    reload.mockResolvedValueOnce(each);
  }
  return {
    list: vi.fn<LoadRunner["list"]>().mockResolvedValue([ORDERS]),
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

const input = (cadence: string, schedule = "shopify_orders_refresh_schedule") => ({
  load: "shopify_orders_dlt_load",
  schedule,
  cadence,
});

describe("load.list", () => {
  it("reads the current cadence from client.yaml on each listing", async () => {
    const { context, repoDir } = await setUp("sam@acme.com");
    const listed = await runCommand("load.list", {}, context);
    expect(listed).toMatchObject({
      ok: true,
      result: {
        loads: [{ schedules: [{ cadence: { setting: SETTING, current: "hourly" } }, {}] }],
      },
    });
    await writeFile(join(repoDir, "client.yaml"), CLIENT_YAML.replace("hourly", "daily"));
    expect(await runCommand("load.list", {}, context)).toMatchObject({
      ok: true,
      result: { loads: [{ schedules: [{ cadence: { current: "daily" } }, {}] }] },
    });
  });
});

describe("load.cadence.preview", () => {
  it.each([
    ["every_5_minutes", true],
    ["hourly", false],
    ["daily", false],
  ] as const)("advises on %s for library loads", async (cadence, canOverlap) => {
    const { context, loads } = await setUp();
    loads.list.mockResolvedValue([{ ...ORDERS, origin: "library" }]);
    expect(await runCommand("load.cadence.preview", input(cadence), context)).toMatchObject({
      ok: true,
      result: { recommended: "hourly", canOverlap },
    });
  });

  it("shows the change in words and every cadence allowed, and changes nothing", async () => {
    const { context, file, loads } = await setUp();
    expect(await runCommand("load.cadence.preview", input("daily"), context)).toEqual({
      ok: true,
      result: {
        setting: SETTING,
        from: "hourly",
        to: "daily",
        inWords: "Hourly to daily",
        allowed: ["every_5_minutes", "hourly", "daily", "weekly"],
      },
    });
    expect(await file()).toBe(CLIENT_YAML);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a cadence faster than the lane",
      input("every_15_minutes"),
      "invalid_input",
      "shopify_orders_dlt_load can run every 5 minutes at the fastest. Its schedule takes every_5_minutes, hourly, daily, weekly.",
    ],
    [
      "a schedule Pipelines times itself",
      input("daily", "shopify_orders_lookback_schedule"),
      "invalid_input",
      "shopify_orders_lookback_schedule runs at times Pipelines sets, so its cadence can't change here.",
    ],
    [
      "a schedule the load doesn't have",
      input("daily", "klaviyo_refresh_schedule"),
      "not_found",
      "shopify_orders_dlt_load has no schedule named klaviyo_refresh_schedule. Its schedules are shopify_orders_refresh_schedule, shopify_orders_lookback_schedule.",
    ],
  ] as const)("refuses %s", async (_what, given, code, message) => {
    const { context } = await setUp();
    expect(await runCommand("load.cadence.preview", given, context)).toEqual({
      ok: false,
      error: { code, message },
    });
  });
});

describe("load.cadence.set", () => {
  it("commits the one value as the person, then reloads the load's code location", async () => {
    const { context, file, loads, repoDir } = await setUp();
    const set = await runCommand("load.cadence.set", input("daily"), context);
    expect(set).toMatchObject({ ok: true, result: { change: { from: "hourly", to: "daily" } } });
    expect(await file()).toBe(CLIENT_YAML.replace("refresh: hourly", "refresh: daily"));
    expect((await logOf(repoDir))[0]).toBe("omar@acme.com: Run shopify_orders_dlt_load daily");
    const [until] = loads.reload.mock.calls[0] ?? [];
    expect(until).toMatchObject({ location: "ingestion", only: ORDERS.name });
    const moved = (cron: string) => [
      { ...ORDERS, schedules: ORDERS.schedules.map((each) => ({ ...each, cron })) },
    ];
    expect(until?.settled(moved("7 * * * *"))).toBe(false);
    expect(until?.settled(moved("7 6 * * *"))).toBe(true);
    expect(until?.settled(moved("7 6 * * 0"))).toBe(false);
    const custom = moved("7 6 * * *");
    const refresh = custom[0]?.schedules[0];
    if (!refresh) {
      throw new Error("Missing test refresh");
    }
    refresh.calendar = { cron: refresh.cron, zone: "UTC", value: { rules: [{ start: "06:07" }] } };
    expect(until?.settled(custom)).toBe(false);
    expect(until?.settled([])).toBe(false);
    const untagged = [
      {
        ...ORDERS,
        schedules: ORDERS.schedules
          .slice(1, 2)
          .map((each) => ({ ...each, name: "shopify_orders_refresh_schedule" })),
      },
    ];
    expect(until?.settled(untagged)).toBe(false);
  });

  it("uses the load returned by the reload without listing it again", async () => {
    const verified = {
      ...ORDERS,
      schedules: ORDERS.schedules.map((schedule) =>
        schedule.name === input("daily").schedule ? { ...schedule, cron: "7 6 * * *" } : schedule,
      ),
    };
    const { context, loads } = await setUp("omar@acme.com", [{ ok: true, load: verified }]);
    expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
      ok: true,
      result: { load: verified },
    });
    expect(loads.list).toHaveBeenCalledOnce();
  });

  it("puts the old cadence back, and reloads again, when Dagster can't load the new one", async () => {
    const refused = { ok: false as const, reason: "ValueError: daily is not allowed" };
    const { context, file, loads, repoDir } = await setUp("omar@acme.com", [refused, { ok: true }]);
    expect(await runCommand("load.cadence.set", input("daily"), context)).toEqual({
      ok: false,
      error: {
        code: "upstream",
        message:
          "Dagster couldn't load shopify_orders_dlt_load at daily. Dagster reported ValueError: daily is not allowed\nDipper put back hourly in client.yaml. Dagster reloaded the restored configuration.",
      },
    });
    expect(await file()).toBe(CLIENT_YAML);
    expect((await logOf(repoDir)).slice(0, 2)).toEqual([
      "omar@acme.com: Put back shopify_orders_dlt_load at hourly",
      "omar@acme.com: Run shopify_orders_dlt_load daily",
    ]);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    const [restore] = loads.reload.mock.calls[1] ?? [];
    expect(restore).toMatchObject({ location: "ingestion", only: ORDERS.name });
    expect(restore?.settled([ORDERS])).toBe(true);
    const withoutTag = ORDERS.schedules.map(({ cadence: _cadence, ...schedule }) => schedule);
    expect(restore?.settled([{ ...ORDERS, schedules: withoutTag }])).toBe(false);
  });

  it("reports both refusals when the old cadence is restored but Dagster won't reload it", async () => {
    const { context, file, loads } = await setUp("omar@acme.com", [
      { ok: false, reason: "daily is no longer allowed" },
      { ok: false, reason: "the code server is unavailable" },
    ]);
    const result = await runCommand("load.cadence.set", input("daily"), context);
    expect(await file()).toBe(CLIENT_YAML);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    const [recovery] = loads.reload.mock.calls[1] ?? [];
    expect(recovery?.settled([ORDERS])).toBe(true);
    expect(recovery?.settled([])).toBe(false);
    expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(result.ok ? "" : result.error.message).toMatch(
      /daily is no longer allowed\nDipper put back hourly.*Recovery reload failed.*the code server is unavailable/u,
    );
  });

  it("reports the restored file when the recovery reload can't reach Dagster", async () => {
    const { context, file, loads } = await setUp("omar@acme.com", [
      { ok: false, reason: "daily is no longer allowed" },
    ]);
    loads.reload.mockRejectedValueOnce(new CommandError("upstream", "Can't reach Dagster."));
    const result = await runCommand("load.cadence.set", input("daily"), context);
    expect(await file()).toBe(CLIENT_YAML);
    expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(result.ok ? "" : result.error.message).toContain(
      "daily is no longer allowed\nDipper put back hourly in client.yaml. Recovery reload failed. Can't reach Dagster.",
    );
  });

  it("reports when the cadence can't be restored and the recovery reload is skipped", async () => {
    const { context, file, loads } = await setUp("omar@acme.com", []);
    const withoutCadence = CLIENT_YAML.replace("      refresh: hourly # orders move all day\n", "");
    loads.reload.mockImplementationOnce(async () => {
      await writeFile(join(context.repoDir, "client.yaml"), withoutCadence);
      return { ok: false, reason: "daily is no longer allowed" };
    });
    const result = await runCommand("load.cadence.set", input("daily"), context);
    expect(await file()).toBe(withoutCadence);
    expect(loads.reload).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(result.ok ? "" : result.error.message).toMatch(
      /daily is no longer allowed\nDipper couldn't restore client\.yaml\..*The recovery reload was skipped/u,
    );
  });

  it("retries a missing Dagster reload without recommitting the saved cadence", async () => {
    const { context, loads, repoDir } = await setUp();
    await writeFile(join(repoDir, "client.yaml"), CLIENT_YAML.replace("hourly", "weekly"));
    await runCommand("load.cadence.set", input("weekly"), context);
    expect(loads.reload).toHaveBeenCalledOnce();
    expect(await logOf(repoDir)).toHaveLength(2);
  });

  it("commits and reloads nothing when the cadence is already the one asked for", async () => {
    const { context, loads, repoDir } = await setUp();
    await runCommand("load.cadence.set", input("hourly"), context);
    expect(await logOf(repoDir)).toHaveLength(2);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it.each(["sam@acme.com", "li@acme.com"])(
    "refuses someone who isn't a developer (%s)",
    async (email) => {
      const { context, file } = await setUp(email);
      expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
        ok: false,
        error: {
          code: "forbidden",
          message: "load.cadence.set needs the developer role or higher.",
        },
      });
      expect(await file()).toBe(CLIENT_YAML);
    },
  );

  it("refuses where client.yaml doesn't set the cadence, and writes nothing", async () => {
    const { context, file } = await setUp();
    const without = CLIENT_YAML.replace("      refresh: hourly # orders move all day\n", "");
    await writeFile(join(context.repoDir, "client.yaml"), without);
    expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
      ok: false,
      error: {
        code: "not_found",
        message: `client.yaml in the client repo doesn't set ${SETTING}.`,
      },
    });
    expect(await file()).toBe(without);
  });

  it("a finished pause on the daily audit does not block a new refresh preset", async () => {
    const text = `${CLIENT_YAML}      audits: {daily: {calendar: {pauseUntil: "2021-12-19T12:00:00Z"}}}\n`;
    const repoDir = await clientRepoWith("client.yaml", text, true);
    const context = { ...contextIn(repoDir, "omar@acme.com", CUBE), loads: runner() };
    expect(await runCommand("load.cadence.preview", input("daily"), context)).toMatchObject({
      ok: true,
    });
    expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
      ok: true,
    });
    expect(await readFile(join(repoDir, "client.yaml"), "utf8")).toBe(
      CLIENT_YAML.replace("refresh: hourly", "refresh: daily"),
    );
  });

  it("never drops a custom audit calendar as a side effect of a preset change", async () => {
    const text = CLIENT_YAML.replace(
      "      refresh: hourly # orders move all day",
      '      refresh: hourly\n      audits: {daily: {calendar: {rules: [{start: "04:00"}]}}}',
    );
    const repoDir = await clientRepoWith("client.yaml", text, true);
    const loads = runner();
    const context = { ...contextIn(repoDir, "omar@acme.com", CUBE), loads };
    const preview = await runCommand("load.cadence.preview", input("daily"), context);
    expect(preview).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(preview.ok ? "" : preview.error.message).toContain("daily audit");
    expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
      ok: false,
    });
    expect(await readFile(join(repoDir, "client.yaml"), "utf8")).toBe(text);
  });

  it("rejects a local calendar that arrived after the Dagster listing", async () => {
    const { context, loads, repoDir, file } = await setUp();
    const edited = `${CLIENT_YAML}      calendar: {rules: [{start: "09:00"}]}\n`;
    await writeFile(join(repoDir, "client.yaml"), edited);
    expect(await runCommand("load.cadence.set", input("daily"), context)).toMatchObject({
      ok: false,
    });
    expect(await file()).toBe(edited);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("keeps a calendar added while a preset write waits for the repo lock", async () => {
    const text = `${CLIENT_YAML}      audits: {daily: {at: "04:00"}}\n`;
    const repoDir = await clientRepoWith("client.yaml", text, true);
    const loads = runner();
    const context = contextIn(repoDir, "omar@acme.com", CUBE);
    const path = join(repoDir, "client.yaml");
    const changed = text.replace('at: "04:00"', 'calendar: {rules: [{start: "05:30"}]}');
    const preparing = Promise.withResolvers<undefined>();
    let saving: ReturnType<typeof runCommand> | undefined;
    await withWriteLock(repoDir, async () => {
      saving = runCommand("load.cadence.set", input("daily"), {
        ...context,
        loads,
        get libraryDir() {
          preparing.resolve(undefined);
          return repoDir;
        },
      });
      await preparing.promise;
      await writeFile(path, changed);
    });
    expect(await saving).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await readFile(path, "utf8")).toBe(changed);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("drops audits.daily when moving to daily and restores it if Dagster refuses", async () => {
    const withAudit = CLIENT_YAML.replace(
      "      refresh: hourly # orders move all day\n",
      '      refresh: hourly # orders move all day\n      audits:\n        daily:\n          at: "04:00"\n',
    );
    const repoDir = await clientRepoWith("client.yaml", withAudit, true);
    const loads = runner([{ ok: false, reason: "daily invalid" }, { ok: true }, { ok: true }]);
    const context = { ...contextIn(repoDir, "omar@acme.com", CUBE), loads };
    const refused = await runCommand("load.cadence.set", input("daily"), context);
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await readFile(join(repoDir, "client.yaml"), "utf8")).toBe(withAudit);

    const ok = await runCommand("load.cadence.set", input("daily"), context);
    expect(ok).toMatchObject({ ok: true });
    expect(await readFile(join(repoDir, "client.yaml"), "utf8")).toBe(
      CLIENT_YAML.replace("refresh: hourly", "refresh: daily"),
    );
  });

  it("preserves an audit stopped in Dagster when it reappears after speeding up a refresh", async () => {
    const dailyYaml = CLIENT_YAML.replace("refresh: hourly", "refresh: daily");
    const repoDir = await clientRepoWith("client.yaml", dailyYaml, true);
    const dailyOrders: Load = {
      ...ORDERS,
      schedules: [
        {
          name: "shopify_orders_refresh_schedule",
          title: "Keep up to date",
          role: "refresh",
          when: "Daily at 6:07 AM",
          cron: "7 6 * * *",
          on: true,
          cadence: { setting: SETTING, allowed: ["every_5_minutes", "hourly", "daily", "weekly"] },
        },
      ],
    };
    const hourlyStoppedAudit: Load = {
      ...ORDERS,
      schedules: [
        {
          name: "shopify_orders_refresh_schedule",
          title: "Keep up to date",
          role: "refresh",
          when: "Every hour at :07",
          cron: "7 * * * *",
          on: true,
          cadence: { setting: SETTING, allowed: ["every_5_minutes", "hourly", "daily", "weekly"] },
        },
        {
          name: "shopify_orders_daily_audit_schedule",
          title: "Daily audit",
          role: "daily_audit",
          when: "Daily at 6:10 AM",
          cron: "10 6 * * *",
          on: false,
          timeSetting: "sources.shopify_orders.schedule.audits.daily.at",
        },
      ],
    };
    const loads = runner([{ ok: true }]);
    loads.list.mockResolvedValueOnce([dailyOrders]).mockResolvedValueOnce([hourlyStoppedAudit]);
    const context = { ...contextIn(repoDir, "omar@acme.com", CUBE), loads };

    const res = await runCommand("load.cadence.set", input("hourly"), context);
    expect(res).toMatchObject({ ok: true, result: { load: hourlyStoppedAudit } });
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });
});
