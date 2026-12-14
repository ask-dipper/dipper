import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import { Value } from "typebox/value";
import { Calendar, CalendarPreview, type CalendarRequest } from "../loads/calendar.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { readCalendar } from "../loads/calendar-file.ts";
import * as writes from "../repo/change.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { parseClientYaml, sourceBlock } from "../sources/client-yaml.ts";
import { clientRepoWith, contextIn } from "./client-repo.ts";

const initial = `version: 1
client: acme
sources:
  orders:
    schedule:
      refresh: hourly # keep my note
  items:
    schedule: {refresh: hourly}
`;
const orders = { load: "orders_load", schedule: "orders_refresh" };
const items = { load: "items_load", schedule: "items_refresh" };
const windows = {
  rules: [{ start: "00:17", everyMinutes: 240, weekdays: [1, 2, 3, 4, 5] }],
  zone: "America/New_York",
};
const audit = { load: items.load, schedule: "items_audit" };
function withAudit(): Load[] {
  const loads = listing(initial);
  const item = loads.find((load) => load.name === items.load);
  if (!item) {
    throw new Error("No items load");
  }
  item.schedules.push({
    name: audit.schedule,
    title: "Daily audit",
    role: "daily_audit",
    on: true,
    when: "Daily at 4",
    cron: "0 4 * * *",
    timeSetting: "sources.items.schedule.audits.daily.at",
    calendar: { cron: "0 4 * * *", zone: "UTC", value: {} },
  });
  return loads;
}

const batch = {
  changes: [
    { ...orders, calendar: windows },
    { ...items, shiftMinutes: 10 },
  ],
};

function listing(yaml: string): Load[] {
  const doc = parseClientYaml(yaml);
  return ["orders", "items"].map((name) => {
    const block = sourceBlock(doc, ["sources", name, "schedule", "calendar"]) ?? {};
    if (!Value.Check(Calendar, block)) {
      throw new Error("invalid calendar on disk");
    }
    return {
      name: `${name}_load`,
      title: name,
      location: "ingestion",
      settings: [],
      schedules: [
        {
          name: `${name}_refresh`,
          title: "Refresh",
          role: "refresh",
          when: "Hourly",
          cron: "7 * * * *",
          calendar: { cron: "7 * * * *", zone: "UTC", value: block },
          timeZone: "UTC",
          on: name === "orders",
          cadence: {
            setting: `sources.${name}.schedule.refresh`,
            allowed: ["hourly", "daily", "weekly"],
          },
        },
      ],
    };
  });
}

async function setup(yaml = initial, read = listing) {
  const repoDir = await clientRepoWith("client.yaml", yaml, true);
  const path = join(repoDir, "client.yaml");
  const file = async () => readFile(path, "utf8");
  const list = async () => read(await file());
  const reload = vi.fn<LoadRunner["reload"]>(async ({ settled }) =>
    settled(await list()) ? { ok: true } : { ok: false, reason: "Stale schedule tags" },
  );
  const loads = {
    list: vi.fn<LoadRunner["list"]>(list),
    locations: vi.fn<LoadRunner["locations"]>(),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload,
  };
  const ctx = contextIn(repoDir, "omar@acme.com", { apiUrl: "http://127.0.0.1:1", secret: "test" });
  const run = async (name: string, input: unknown) => runCommand(name, input, { ...ctx, loads });
  const preview = async (input: CalendarRequest) => {
    const result = await run("load.schedule.preview", input);
    if (!result.ok || !Value.Check(CalendarPreview, result.result)) {
      throw new Error(JSON.stringify(result));
    }
    return result.result;
  };
  const apply = async (input: CalendarRequest) =>
    run("load.schedule.apply", { ...input, version: (await preview(input)).version });
  return { path, file, loads, run, preview, apply, ctx };
}

describe("advanced schedules", () => {
  it("previews local starts, commits and verifies a batch in one reload, and undoes it without switching anything", async () => {
    const { preview, apply, file, loads } = await setup();
    const plan = await preview(batch);
    expect(plan.changes[0]?.next[0]).toContain("12:17");
    expect(plan.changes[1]).toMatchObject({ on: false, next: [] });
    expect(await file()).toBe(initial);
    expect(await apply(batch)).toMatchObject({
      ok: true,
      result: { changed: ["orders_refresh", "items_refresh"] },
    });
    expect(loads.reload).toHaveBeenCalledTimes(1);
    expect(await file()).toContain("# keep my note");
    expect(listing(await file())[0]?.schedules[0]?.calendar?.value).toEqual(windows);
    expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
    expect(await file()).toBe(initial);
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });

  it("edits and undoes only the chosen tab when both tags name the connection", async () => {
    const yaml = `sources:
  google_sheets:
    team_budget:
      schedule: {refresh: hourly}
      tables:
        east_sales: {tab_id: 0}
        west: {tab_id: 1}
`;
    const connection = "sources.google_sheets.team_budget";
    const tabs = (text: string): Load[] =>
      ["east_sales", "west"].map((tab) => {
        const name = `google_sheets_team_budget_${tab}`;
        const own = `${connection}.tables.${tab}.schedule`;
        const path = parseClientYaml(text).hasIn(own.split(".")) ? own : `${connection}.schedule`;
        return {
          name: `${name}_load`,
          title: tab,
          location: "ingestion",
          settings: [],
          schedules: [
            {
              name: `${name}_refresh_schedule`,
              title: "Refresh",
              when: "Hourly",
              cron: "7 * * * *",
              on: true,
              role: "refresh",
              cadence: { setting: `${path}.refresh`, allowed: ["hourly", "daily"] },
              calendar: {
                cron: "7 * * * *",
                zone: "UTC",
                value: readCalendar(text, `${path}.calendar`),
              },
            },
          ],
        };
      });
    const { apply, file } = await setup(yaml, tabs);
    const change = {
      load: "google_sheets_team_budget_east_sales_load",
      schedule: "google_sheets_team_budget_east_sales_refresh_schedule",
      calendar: windows,
    };
    expect(await apply({ changes: [change] })).toMatchObject({ ok: true });
    const updated = tabs(await file());
    expect(updated[0]?.schedules[0]?.calendar?.value).toEqual(windows);
    expect(updated[1]?.schedules[0]?.calendar?.value).toEqual({});
    expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
    expect(await file()).toBe(yaml);
  });

  it.each(["edited", "staged"])(
    "preserves changes %s while Dagster is being read",
    async (kind) => {
      const { preview, file, loads, path, ctx, run } = await setup();
      const { version } = await preview(batch);
      const outside = `${initial}# external\n`;
      loads.list.mockImplementationOnce(async () => {
        await writeFile(path, outside);
        if (kind === "staged") {
          await git(ctx.repoDir, ["add", "--", "client.yaml"]);
          await writeFile(path, initial);
        }
        return listing(initial);
      });
      expect(await run("load.schedule.apply", { ...batch, version })).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
      expect(await file()).toBe(kind === "staged" ? initial : outside);
      expect(await git(ctx.repoDir, ["show", ":client.yaml"])).toBe(
        kind === "staged" ? outside : initial,
      );
      expect(loads.reload).not.toHaveBeenCalled();
    },
  );

  it("preserves an edit staged just before the file writer takes the index", async () => {
    const { apply, ctx, path, file, loads } = await setup();
    const outside = `${initial}# keep this staged\n`;
    const write = writes.applyRepoChanges;
    const delayed = vi.spyOn(writes, "applyRepoChanges").mockImplementationOnce(async (...args) => {
      await writeFile(path, outside);
      await git(ctx.repoDir, ["add", "--", "client.yaml"]);
      await writeFile(path, initial);
      return write(...args);
    });
    try {
      expect(await apply(batch)).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(await git(ctx.repoDir, ["show", ":client.yaml"])).toBe(outside);
      expect(await file()).toBe(initial);
      expect(loads.reload).not.toHaveBeenCalled();
    } finally {
      delayed.mockRestore();
    }
  });

  it("keeps a staged edit during recovery even when the working copy matches the batch", async () => {
    const { apply, ctx, path, file, loads } = await setup();
    loads.reload.mockImplementationOnce(async () => {
      const written = await file();
      await writeFile(path, `${initial}# staged\n`);
      await git(ctx.repoDir, ["add", "--", "client.yaml"]);
      await writeFile(path, written);
      return { ok: false, reason: "reload failed" };
    });
    const result = await apply(batch);
    expect(result.ok ? "" : result.error.message).toContain("Could not restore");
    expect(await git(ctx.repoDir, ["show", ":client.yaml"])).toBe(`${initial}# staged\n`);
    expect(await file()).not.toBe(initial);
  });

  it("can still undo the last successful batch after a verified recovery", async () => {
    const { apply, loads, file } = await setup();
    expect(await apply(batch)).toMatchObject({ ok: true });
    const saved = await file();
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "rejected" });
    expect(await apply({ changes: [{ ...orders, shiftMinutes: 60 }] })).toMatchObject({
      ok: false,
    });
    expect(await file()).toBe(saved);
    expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
    expect(await file()).toBe(initial);
  });

  it("waits until batch verification finishes to switch the schedule", async () => {
    const { apply, loads, file, run } = await setup();
    const started = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const actions: string[] = [];
    loads.reload.mockImplementationOnce(async () => {
      started.resolve(undefined);
      await release.promise;
      actions.push("verified");
      return { ok: true };
    });
    loads.switchSchedule.mockImplementationOnce(async () => {
      actions.push("switched");
      const [load] = listing(await file());
      if (!load) {
        throw new Error("No load");
      }
      return load;
    });
    const saved = apply(batch);
    await started.promise;
    const switched = run("load.schedule", { ...orders, on: false });
    await Promise.resolve();
    release.resolve(undefined);
    expect(await saved).toMatchObject({ ok: true });
    expect(await switched).toMatchObject({ ok: true });
    expect(actions).toEqual(["verified", "switched"]);
  });

  it("does not roll back verified timing when a switch changes outside Dipper", async () => {
    const { apply, loads, file } = await setup();
    loads.reload.mockImplementationOnce(async ({ settled }) => {
      const updated = listing(await file());
      for (const load of updated) {
        for (const schedule of load.schedules) {
          schedule.on = false;
        }
      }
      return settled(updated) ? { ok: true } : { ok: false, reason: "did not settle" };
    });
    expect(await apply(batch)).toMatchObject({ ok: true });
    expect(loads.reload).toHaveBeenCalledTimes(1);
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });

  it("keeps an external clock readable without offering an edit for a missing setting", async () => {
    const { loads, run, file } = await setup();
    const outside = listing(initial).map((load) => ({
      ...load,
      schedules: load.schedules.map((schedule) => ({
        ...schedule,
        cadence: { setting: "sources.other.schedule.refresh", allowed: ["hourly", "daily"] },
      })),
    }));
    loads.list.mockResolvedValue(outside);
    const shown = await run("load.list", {});
    const readable = outside.map((load) => ({
      ...load,
      schedules: load.schedules.map(({ calendar: _, ...schedule }) => schedule),
    }));
    expect(shown).toEqual({ ok: true, result: { loads: readable } });
    expect(await run("load.schedule.preview", batch)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(await file()).toBe(initial);
  });

  it("accepts the same change when chat approval sorts its JSON keys", async () => {
    const { preview, run } = await setup();
    const { version } = await preview(batch);
    const reordered = {
      zone: windows.zone,
      rules: [{ everyMinutes: 240, start: "00:17", weekdays: [1, 2, 3, 4, 5] }],
    };
    const changes = [
      { ...orders, calendar: reordered },
      { ...items, shiftMinutes: 10 },
    ];
    expect(await run("load.schedule.apply", { changes, version })).toMatchObject({ ok: true });
  });
  it("undo works when Pipelines sorts the keys in its calendar tag", async () => {
    const { apply, file, loads } = await setup();
    expect(await apply(batch)).toMatchObject({ ok: true });
    const read = listing(await file());
    const tag = read[0]?.schedules[0]?.calendar;
    if (!tag) {
      throw new Error("missing tag");
    }
    tag.value = {
      rules: [{ everyMinutes: 240, start: "00:17", weekdays: [1, 2, 3, 4, 5] }],
      zone: "America/New_York",
    };
    loads.list.mockResolvedValue(read);
    expect(await apply({ undo: "latest" })).toMatchObject({ ok: true });
    expect(await file()).toBe(initial);
  });

  it("makes preset changes available again when a temporary hold expires", async () => {
    const { apply, ctx, loads } = await setup();
    expect(await apply({ changes: [{ ...orders, skipNext: true }] })).toMatchObject({ ok: true });
    const later = { ...ctx, loads, now: () => new Date("2026-11-18T15:00:00Z") };
    expect(
      await runCommand("load.cadence.preview", { ...orders, cadence: "daily" }, later),
    ).toMatchObject({ ok: true });
  });

  it("doesn't let a preset pretend to override a custom calendar", async () => {
    const { apply, run, file } = await setup();
    expect(await apply(batch)).toMatchObject({ ok: true });
    const before = await file();
    const changes: [string, unknown][] = [
      ["load.cadence.preview", { ...orders, cadence: "weekly" }],
      ["load.cadence.set", { ...orders, cadence: "weekly" }],
      ["load.time.set", { ...orders, at: "05:00" }],
    ];
    for (const [name, input] of changes) {
      const reply = await run(name, input);
      expect(reply.ok).toBe(false);
      expect(reply.ok ? "" : reply.error.message).toContain("load.schedule.preview");
    }
    expect(await file()).toBe(before);
  });

  it("won't silently include a newer edit or restore over a later change", async () => {
    const { run, preview, apply, path, file } = await setup();
    const plan = await preview(batch);
    await writeFile(path, `${initial}# changed\n`);
    expect(await run("load.schedule.apply", { ...batch, version: plan.version })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    await writeFile(path, initial);
    expect(await apply(batch)).toMatchObject({ ok: true });
    const later = `${await file()}# another change\n`;
    await writeFile(path, later);
    expect(await run("load.schedule.preview", { undo: "latest" })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await file()).toBe(later);
  });

  it("leaves local client.yaml edits out of a batch even if they predate its preview", async () => {
    const { apply, file, loads, path } = await setup();
    const edited = `${initial}# A local note\n`;
    await writeFile(path, edited);
    expect(await apply(batch)).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await file()).toBe(edited);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("does not promise skipped starts for an audit waiting for its refresh", async () => {
    const { loads, preview, run } = await setup();
    loads.list.mockResolvedValue(withAudit());
    const result = await run("load.schedule.preview", { changes: [{ ...audit, skipNext: true }] });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const { changes } = await preview({ changes: [{ ...audit, pauseUntil: "2026-11-20T06:00" }] });
    expect(changes[0]?.next).toEqual([]);
    expect(changes[0]?.warnings.join(" ")).not.toContain("Skipped starts");
  });

  it("allows an audit downstream of its own refresh but still checks audit inputs", async () => {
    const { loads, preview, run } = await setup();
    loads.list.mockResolvedValue(withAudit());
    const after = (load: string) => ({ ...audit, calendar: { after: [load] } });
    const { changes } = await preview({
      changes: [{ ...orders, calendar: { after: [items.load] } }, after(orders.load)],
    });
    expect(changes[1]?.after).toContain(orders.load);
    expect((await preview({ changes: [after(items.load)] })).changes[0]?.after).toContain(
      items.load,
    );
    expect(await run("load.schedule.preview", { changes: [after("unknown_load")] })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses inputs found only in another code location before committing", async () => {
    const { run, loads } = await setup(initial, (text) =>
      listing(text).map((load) =>
        load.name === items.load ? { ...load, location: "remote" } : load,
      ),
    );
    const changes = [{ ...orders, calendar: { after: [items.load] } }];
    expect(await run("load.schedule.preview", { changes })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("skips only Dagster's advanced preset start on a spring gap and previews the same time on reset", async () => {
    const { ctx, loads, file } = await setup(initial, (text) =>
      listing(text).map((load) => ({
        ...load,
        schedules: load.schedules.map((s) => ({
          ...s,
          cron: "30 2 * * *",
          calendar: {
            cron: "30 2 * * *",
            zone: "America/New_York",
            value: s.calendar?.value ?? {},
          },
          nextRunAt: "2026-03-08T07:00:00.000Z",
        })),
      })),
    );
    const context = { ...ctx, loads, now: () => new Date("2026-03-08T06:00:00Z") };
    const changes = [{ ...orders, skipNext: true }];
    const result = await runCommand("load.schedule.preview", { changes }, context);
    if (!result.ok || !Value.Check(CalendarPreview, result.result)) {
      throw new Error(JSON.stringify(result));
    }
    expect(result.result.changes[0]?.warnings.join(" ")).toContain("03:00");
    expect(result.result.changes[0]?.next[0]).toContain("Mar 9");
    const applied = await runCommand(
      "load.schedule.apply",
      { changes, version: result.result.version },
      context,
    );
    expect(applied).toMatchObject({ ok: true });
    expect(await file()).toContain("2026-03-08T07:00:01Z");
    const reset = await runCommand(
      "load.schedule.preview",
      { changes: [{ ...orders, reset: true }] },
      context,
    );
    if (!reset.ok || !Value.Check(CalendarPreview, reset.result)) {
      throw new Error(JSON.stringify(reset));
    }
    expect(reset.result.changes[0]?.next[0]).toContain("03:00");
  });

  it("refuses a skip too close to the tick to reload the scheduler", async () => {
    const { ctx, file, loads, preview } = await setup();
    const changes = [{ ...orders, skipNext: true as const }];
    const { version } = await preview({ changes });
    const late = { ...ctx, loads, now: () => new Date("2026-11-18T14:06:50Z") };
    const reply = await runCommand("load.schedule.apply", { changes, version }, late);
    expect(reply).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await file()).toBe(initial);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("restores the batch if a skip passes before the reload is verified", async () => {
    const { ctx, file, loads, preview } = await setup();
    const changes = [{ ...orders, skipNext: true as const }];
    const { version } = await preview({ changes });
    let clock = ctx.now();
    loads.reload.mockImplementationOnce(async ({ settled }) => {
      clock = new Date("2026-11-18T14:07:00Z");
      expect(settled(listing(await file()))).toBe(true);
      return { ok: true };
    });
    const reply = await runCommand(
      "load.schedule.apply",
      { changes, version },
      { ...ctx, loads, now: () => clock },
    );
    expect(reply).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(reply.ok ? "" : reply.error.message).toContain("may have started");
    expect(await file()).toBe(initial);
    expect(loads.reload).toHaveBeenCalledTimes(2);
  });

  it("detects input cycles, unknown jobs, duplicate targets and lane conflicts before writes", async () => {
    const { run, file, loads } = await setup();
    for (const changes of [
      [
        { ...orders, calendar: { after: [items.load] } },
        { ...items, calendar: { after: [orders.load] } },
      ],
      [{ ...orders, calendar: { after: ["unknown_load"] } }],
      [
        { ...orders, shiftMinutes: 5 },
        { ...orders, shiftMinutes: 10 },
      ],
      [{ ...items, calendar: { rules: [{ start: "01:20" }, { start: "01:45" }] } }],
    ]) {
      expect(await run("load.schedule.preview", { changes })).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
    expect(await file()).toBe(initial);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses a maintenance job as an input before reloading and accepts a manual source", async () => {
    const { run, preview, loads } = await setup();
    const manual = {
      name: "manual_load",
      title: "Manual",
      location: "ingestion",
      settings: [],
      schedules: [],
    };
    loads.list.mockResolvedValue([
      ...listing(initial),
      { ...manual, dataset: "raw_manual" },
      { ...manual, name: "lake_move" },
    ]);
    const input = (name: string) => ({ changes: [{ ...orders, calendar: { after: [name] } }] });
    expect(await run("load.schedule.preview", input("lake_move"))).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect((await preview(input("manual_load"))).changes[0]?.after).toContain("manual_load");
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("a hold skips one exact tick, covers no other schedule, and can be ended early", async () => {
    const { apply, file, loads } = await setup();
    expect(await apply({ changes: [{ ...orders, skipNext: true }] })).toMatchObject({ ok: true });
    expect(listing(await file())[0]?.schedules[0]?.calendar?.value.pauseUntil).toBe(
      "2026-11-18T14:07:01Z",
    );
    expect(await apply({ changes: [{ ...orders, resume: true }] })).toMatchObject({ ok: true });
    expect(await file()).toBe(initial);
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });

  it("identifies the skipped start, and distinguishes monthly timing from no windows", async () => {
    const { preview, apply, loads } = await setup();
    const skip = await preview({ changes: [{ ...orders, skipNext: true }] });
    expect(skip.changes[0]?.warnings.join(" ")).toContain("14:07");
    const monthly = await preview({
      changes: [{ ...orders, calendar: { rules: [{ monthDay: 31, start: "06:17" }] } }],
    });
    expect(monthly.changes[0]?.warnings.join(" ")).not.toContain("disabled");
    expect(monthly.changes[0]?.warnings.join(" ")).toContain("Reports may be out of date");
    const empty = { changes: [{ ...orders, calendar: { rules: [] } }] };
    const plan = await preview(empty);
    expect(plan.changes[0]).toMatchObject({ on: true, next: [], after: "No time windows" });
    expect(await apply(empty)).toMatchObject({ ok: true });
    expect(loads.switchSchedule).not.toHaveBeenCalled();
  });

  it("requires fresh approval if a reviewed start passes before the calendar is saved", async () => {
    const { preview, ctx, loads } = await setup();
    const request = { changes: [{ ...orders, calendar: { rules: [{ start: "14:01" }] } }] };
    const { version } = await preview(request);
    const later = { ...ctx, loads, now: () => new Date("2026-11-18T14:02:00Z") };
    expect(await runCommand("load.schedule.apply", { ...request, version }, later)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("rolls back every entry and verifies recovery when one schedule doesn't settle", async () => {
    const { apply, file, loads } = await setup();
    loads.reload.mockImplementationOnce(async ({ settled }) => {
      const [first] = listing(await file());
      const [, second] = listing(initial);
      if (first && second && settled([first, second])) {
        throw new Error("accepted partial reload");
      }
      return { ok: false, reason: "Only one changed" };
    });
    expect(await apply(batch)).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await file()).toBe(initial);
    expect(loads.reload).toHaveBeenCalledTimes(2);
  });

  it("rejects a stale preview after the tick passed, and doesn't offer the feature to a viewer or old Dagster", async () => {
    const { ctx, loads, run, preview } = await setup();
    const request: CalendarRequest = { changes: [{ ...orders, skipNext: true }] };
    const { version } = await preview(request);
    const later = { ...ctx, loads, now: () => new Date("2026-11-18T14:08:00Z") };
    expect(await runCommand("load.schedule.apply", { ...request, version }, later)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    const viewer = contextIn(ctx.repoDir, "sam@acme.com", {
      apiUrl: "http://127.0.0.1:1",
      secret: "test",
    });
    expect(await runCommand("load.schedule.preview", batch, { ...viewer, loads })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    loads.list.mockResolvedValueOnce(
      listing(initial).map((load) => ({
        ...load,
        schedules: load.schedules.map(({ calendar: _, ...schedule }) => schedule),
      })),
    );
    expect(await run("load.schedule.preview", batch)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});
