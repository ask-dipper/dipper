// How often and when a load runs, changed through load.schedule.preview and load.schedule.apply.
// The Dagster here reads client.yaml again on each reload, as Dipper Connectors does.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { fieldsOf } from "../json.ts";
import { scheduleFile } from "../loads/client-yaml.ts";
import { readSetting } from "../loads/calendar-file.ts";
import type { CalendarEdit } from "../loads/calendar.ts";
import type { Load, LoadSchedule } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const cube = fakeCube();
const CRONS: Readonly<Record<string, string>> = {
  every_15_minutes: "7-59/15 * * * *",
  hourly: "37 * * * *",
  daily: "37 6 * * *",
  weekly: "37 6 * * 0",
};
const TIMED = "sources:\n  orders: # the shop\n    schedule:\n      refresh: daily # settled\n";
const refresh = { load: "orders_load", schedule: "orders_refresh" };
const audit = { load: "orders_load", schedule: "orders_daily_audit" };

function cronOf(cadence: string, at: string | undefined): string {
  const [, , ...days] = (CRONS[cadence] ?? "").split(" ");
  const [hour, minute] = (at ?? "").split(":").map(Number);
  return at === undefined ? (CRONS[cadence] ?? "") : [minute, hour, ...days].join(" ");
}

interface Options {
  /** Where the refresh schedule's tags say its settings are. */
  readonly block?: string;
  readonly job?: string;
  /** Whether Dagster lets a calendar be set, as an older or another scheduler doesn't. */
  readonly calendars?: boolean;
}

async function setup(
  text: string,
  { block = "sources.orders", job, calendars = true }: Options = {},
) {
  const repoDir = await clientRepoWith("client.yaml", text, true);
  const path = join(repoDir, "client.yaml");
  const file = async () => readFile(path, "utf8");
  const own = job === undefined ? block : `${block}.tables.prices`;
  const dagster = { stuck: false, reloads: 0 };
  const read = async (): Promise<Load[]> => {
    const now = scheduleFile(await file());
    const main = readSetting(now, `${own}.schedule.calendar`);
    const daily = readSetting(now, `${own}.schedule.audits.daily.calendar`);
    const scheduled = (cron: string, value: object): Omit<LoadSchedule, "name" | "title"> => ({
      cron,
      when: cron,
      on: true,
      timeZone: "UTC",
      ...(calendars ? { calendar: { cron, zone: "UTC", value } } : {}),
    });
    return [
      {
        name: job ?? refresh.load,
        title: "Orders",
        location: "acme",
        jobRole: "load",
        origin: "library",
        settings: [],
        schedules: [
          {
            ...scheduled(cronOf(main.cadence ?? "", main.at), main.calendar),
            name: refresh.schedule,
            title: "Keep up to date",
            role: "refresh",
            cadence: {
              setting: `${block}.schedule.refresh`,
              timeSetting: `${block}.schedule.at`,
              allowed: ["every_15_minutes", "hourly", "daily", "weekly"],
            },
          },
          {
            ...scheduled(cronOf("daily", daily.at), daily.calendar),
            name: audit.schedule,
            title: "Daily audit",
            role: "daily_audit",
            timeSetting: `${block}.schedule.audits.daily.at`,
          },
        ],
      },
    ];
  };
  let loads = await read();
  const unexpected = (): never => {
    throw new Error("Unexpected Dagster mutation");
  };
  const context: Context = {
    ...contextIn(repoDir, "omar@acme.com", cube.cube),
    now: () => new Date("2026-11-18T14:20:00Z"),
    loads: {
      list: async () => Promise.resolve(loads),
      locations: unexpected,
      start: unexpected,
      switchSchedule: unexpected,
      reload: async ({ settled }) => {
        dagster.reloads += 1;
        loads = dagster.stuck ? loads : await read();
        return settled(loads) ? { ok: true } : { ok: false, reason: "It kept the old times." };
      },
    },
  };
  const preview = async (...changes: CalendarEdit[]) =>
    runCommand("load.schedule.preview", { changes }, context);
  const apply = async (request: { changes: CalendarEdit[] } | { undo: string }) => {
    const shown = await runCommand("load.schedule.preview", request, context);
    const version = shown.ok ? fieldsOf(shown.result).get("version") : "";
    return runCommand("load.schedule.apply", { ...request, version }, context);
  };
  return { path, file, dagster, preview, apply };
}

it("sets how often and when together, and undoes it exactly", async () => {
  const before = "sources:\n  orders: # the shop\n    schedule:\n      refresh: hourly # busy\n";
  const { file, preview, apply } = await setup(before);
  const edit = { ...refresh, cadence: "weekly", at: "08:05" };
  expect(await preview(edit)).toMatchObject({
    ok: true,
    result: {
      changes: [{ before: "Every hour at :37", after: "Sundays at 8:05 AM", next: { length: 5 } }],
    },
  });
  expect(await file()).toBe(before);
  expect(await apply({ changes: [edit] })).toMatchObject({
    ok: true,
    result: { changed: [refresh.schedule] },
  });
  expect(await file()).toBe(
    'sources:\n  orders: # the shop\n    schedule:\n      refresh: weekly # busy\n      at: "08:05"\n',
  );
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(before);
});

it("says a time is picked for it, rather than guessing one", async () => {
  const { preview } = await setup(TIMED.replace("daily", "hourly"));
  expect(await preview({ ...refresh, cadence: "daily" })).toMatchObject({
    ok: true,
    result: { changes: [{ after: "Daily, at a time Dipper Connectors picks", next: [] }] },
  });
});

it("takes the time of day out for a faster cadence, and puts it back on undo", async () => {
  const before = `${TIMED}      at: "08:05"\n`;
  const { file, preview, apply } = await setup(before);
  const edit = { ...refresh, cadence: "every_15_minutes" };
  const shown = await preview(edit);
  expect(shown).toMatchObject({ ok: true, result: { changes: [{ after: "Every 15 minutes" }] } });
  expect(JSON.stringify(shown)).toContain("runs can overlap. Hourly is recommended.");
  expect(JSON.stringify(shown)).toContain("This removes its time of day, 08:05.");
  expect(await apply({ changes: [edit] })).toMatchObject({ ok: true });
  expect(await file()).toBe(TIMED.replace("daily", "every_15_minutes"));
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(before);
});

it("drops the daily audit's time with a daily refresh, but never its custom windows", async () => {
  const hourly = TIMED.replace("daily", "hourly");
  const timed = `${hourly}      audits:\n        daily:\n          at: "02:00"\n`;
  const { file, apply } = await setup(timed);
  expect(await apply({ changes: [{ ...refresh, cadence: "daily" }] })).toMatchObject({ ok: true });
  expect(await file()).toBe(TIMED);
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(timed);

  const custom = timed.replace('at: "02:00"', 'calendar: {"rules":[{"start":"02:00"}]}');
  const kept = await setup(custom);
  const daily = { ...refresh, cadence: "daily" };
  expect(await kept.preview(daily)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  const both = await setup(timed);
  expect(await both.preview(daily, { ...audit, at: "03:00" })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("sets an audit's time of day, adding the audit where client.yaml has none", async () => {
  const { file, apply } = await setup(TIMED.replace("daily", "hourly"));
  expect(await apply({ changes: [{ ...audit, at: "03:00" }] })).toMatchObject({ ok: true });
  expect(
    readSetting(scheduleFile(await file()), "sources.orders.schedule.audits.daily.calendar").at,
  ).toBe("03:00");
});

it.each([
  ["a cadence its source can't run at", "hourly", { ...refresh, cadence: "every_5_minutes" }],
  ["a time of day for an hourly refresh", "hourly", { ...refresh, at: "08:00" }],
  ["a cadence for an audit", "hourly", { ...audit, cadence: "weekly" }],
])("refuses %s", async (_, cadence, edit) => {
  const { preview } = await setup(TIMED.replace("daily", cadence));
  expect(await preview(edit)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});

it("refuses a preset while custom windows still set the times", async () => {
  const { preview } = await setup(`${TIMED}      calendar: {"rules":[{"start":"09:00"}]}\n`);
  const reply = await preview({ ...refresh, cadence: "hourly" });
  expect(!reply.ok && reply.error.message).toMatch(/custom timing.*reset/i);
});

it("restores client.yaml when Dagster keeps the old times", async () => {
  const { file, dagster, apply } = await setup(TIMED);
  dagster.stuck = true;
  const reply = await apply({ changes: [{ ...refresh, cadence: "hourly" }] });
  expect(!reply.ok && reply.error.message).toMatch(/kept the old times.*Restored client.yaml/);
  expect(await file()).toBe(TIMED);
});

it("loads a cadence again that was saved but never reached Dagster", async () => {
  const { path, dagster, apply } = await setup(TIMED.replace("daily", "hourly"));
  await writeFile(path, TIMED);
  const changes = [{ ...refresh, cadence: "daily" }];
  expect(await apply({ changes })).toMatchObject({
    ok: true,
    result: { changed: [refresh.schedule] },
  });
  expect(await apply({ changes })).toMatchObject({ ok: true, result: { changed: [] } });
  expect(dagster.reloads).toBe(1);
});

it("gives a tab its own schedule and leaves its connection's alone", async () => {
  const text =
    'sources:\n  google_sheets:\n    main:\n      schedule:\n        refresh: daily\n        at: "08:05"\n      tables:\n        prices:\n          sheet: Prices\n';
  const job = "google_sheets_main_prices_load";
  const { file, apply } = await setup(text, { block: "sources.google_sheets.main", job });
  const edit = { load: job, schedule: refresh.schedule, cadence: "weekly" };
  expect(await apply({ changes: [edit] })).toMatchObject({ ok: true });
  const path = "sources.google_sheets.main";
  const changed = scheduleFile(await file());
  expect(readSetting(changed, `${path}.schedule.calendar`).cadence).toBe("daily");
  expect(readSetting(changed, `${path}.tables.prices.schedule.calendar`)).toMatchObject({
    cadence: "weekly",
    at: "08:05",
  });
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(text);
});

it("edits a tab's inherited refresh and audit in one batch, then restores the exact file", async () => {
  const text = `sources:
  google_sheets:
    main:
      schedule: {refresh: hourly} # default
      tables:
        prices: {sheet: Prices} # keep
        costs: {sheet: Costs}
`;
  const job = "google_sheets_main_prices_load";
  const { file, apply } = await setup(text, { block: "sources.google_sheets.main", job });
  const changes = [
    { ...refresh, load: job, cadence: "every_15_minutes" },
    { ...audit, load: job, at: "02:30" },
  ];
  expect(await apply({ changes })).toMatchObject({ ok: true });
  const changed = await file();
  expect(changed).toBe(
    text.replace(
      "{sheet: Prices}",
      '{sheet: Prices, schedule: {"refresh":"every_15_minutes", audits: {"daily":{"at":"02:30"}}}}',
    ),
  );
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(text);
});

it("keeps the comment inside an empty audit mapping", async () => {
  const text = `${TIMED.replace("daily", "hourly")}      audits: { # optional times\n      }\n`;
  const { file, apply } = await setup(text);
  expect(await apply({ changes: [{ ...audit, at: "02:30" }] })).toMatchObject({ ok: true });
  expect(await file()).toBe(text.replace("audits: {", 'audits: {daily: {"at":"02:30"}'));
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(text);
});

it("preserves a schedule's quotes and comment when removing an inline time", async () => {
  const text = "sources:\n  orders:\n    schedule: {at: \"07:30\", refresh: 'daily'} # keep\n";
  const { file, apply } = await setup(text);
  expect(await apply({ changes: [{ ...refresh, cadence: "hourly" }] })).toMatchObject({ ok: true });
  expect(await file()).toBe(text.replace('at: "07:30", ', "").replace("daily", "hourly"));
  expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
  expect(await file()).toBe(text);
});

it("changes a preset on a Dagster without custom timing, which refuses a calendar", async () => {
  const { apply, preview } = await setup(TIMED, { calendars: false });
  expect(await apply({ changes: [{ ...refresh, at: "08:05" }] })).toMatchObject({ ok: true });
  expect(await preview({ ...refresh, shiftMinutes: 5 })).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
});
