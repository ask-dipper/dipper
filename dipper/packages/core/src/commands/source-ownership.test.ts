import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import { parse } from "yaml";
import { runsWith } from "../test/active-runs.ts";
import { loadsShown } from "../loads/shown.ts";
import { runCommand } from "../registry.ts";
import { commitAll } from "../test/client-repo.ts";
import { git } from "../repo/git.ts";
import { contractWithSheets, setUp } from "../test/sources.ts";
import type { Load } from "../loads/runner.ts";

const JOB = "google_sheets_catalog_eu_prices_load";
const TARGET = { source: "google_sheets", connection: "catalog" };
const DAILY = { settings: { schedule: { refresh: "daily" } } };
const TAB = { spreadsheet_id: "sheet", tab_id: 0 };
const load = (name: string, connection: string): Load => ({
  name,
  title: name,
  location: connection,
  dataset: `raw_${connection}`,
  settings: [],
  schedules: [],
});
async function setup(short: string, long: string) {
  const base = await setUp();
  if (base.context.sources === undefined) {
    throw new Error("No source fixture");
  }
  await copyFile(await contractWithSheets(), base.context.sources.contract);
  const path = join(base.repoDir, "client.yaml");
  const yaml = JSON.stringify({
    sources: {
      google_sheets: {
        catalog: { tables: { targets: TAB, [short]: TAB } },
        catalog_eu: { tables: { [long]: TAB } },
      },
    },
  });
  await writeFile(path, yaml);
  base.loads.list.mockReset().mockResolvedValue([load(JOB, "catalog_eu")]);
  await mkdir(join(base.repoDir, "transform"), { recursive: true });
  await writeFile(join(base.repoDir, "transform/dbt_project.yml"), "name: acme\n");
  return { ...base, context: { ...base.context, cubeDrafts: base.settingsDir }, path, yaml };
}

describe("overlapping per-tab job names", () => {
  it("uses the same client.yaml for a tab's inherited timing and owner", async () => {
    const { context, path, repoDir } = await setup("eu_prices", "other");
    const connection = { tables: { eu_prices: TAB }, ...DAILY.settings };
    await writeFile(path, JSON.stringify({ sources: { google_sheets: { catalog: connection } } }));
    const schedule = {
      name: "refresh",
      title: "Refresh",
      when: "Daily",
      cron: "5 6 * * *",
      on: true,
      cadence: {
        setting: "sources.google_sheets.catalog.tables.eu_prices.schedule.refresh",
        allowed: ["daily", "weekly"],
      },
    };
    const timed = { ...load(JOB, "catalog"), schedules: [schedule] };
    let reads = 0;
    const listing = async (job: Load) =>
      loadsShown(
        {
          sources: context.sources,
          get repoDir() {
            reads++;
            return repoDir;
          },
        },
        [job],
      );
    expect(await listing(timed)).toMatchObject([
      {
        connection: { name: "catalog" },
        schedules: [{ cadence: { current: "daily" } }],
      },
    ]);
    // client.yaml once, and dipper.config.yaml once for what people call the connection.
    expect(reads).toBe(2);

    await writeFile(path, "sources: [");
    // Only a schedule lookup requires well-formed YAML.
    expect(await listing(load(JOB, "catalog"))).toMatchObject([{ origin: "library" }]);
    expect(await listing(timed).catch((error: unknown) => error)).toMatchObject({
      code: "invalid_input",
    });
  });
  it("rejects the wrong cron on an inheriting tab and waits for its original cron on rollback", async () => {
    const { context, loads, yaml, path } = await setup("targets", "prices");
    const timed = (cron: string) => ({
      ...load("google_sheets_catalog_targets_load", "catalog"),
      schedules: [
        {
          name: "refresh",
          title: "Refresh",
          when: "Weekly",
          cron,
          on: false,
          cadence: {
            setting: "sources.google_sheets.catalog.tables.targets.schedule.refresh",
            allowed: ["daily", "weekly"],
          },
        },
      ],
    });
    const weekly = timed("5 6 * * 0"),
      daily = timed("5 6 * * *");
    loads.list.mockResolvedValue([weekly]);
    expect(await runCommand("source.set", { ...TARGET, ...DAILY }, context)).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    const [apply, undo] = loads.reload.mock.calls.map(([change]) => change.settled);
    expect(apply?.([weekly])).toBe(false);
    expect(apply?.([daily])).toBe(true);
    expect(undo?.([daily])).toBe(false);
    expect(undo?.([weekly])).toBe(true);
    expect(await readFile(path, "utf8")).toBe(yaml);
  });
  it("does not attribute a known sibling run to an off connection", async () => {
    const { context, path } = await setup("eu_prices", "other");
    await writeFile(
      path,
      JSON.stringify({ sources: { google_sheets: { catalog: { tables: { eu_prices: TAB } } } } }),
    );
    const runs = runsWith([
      { id: "active", job: JOB, status: "running", queuedAt: "2026-01-01T00:00:00Z" },
    ]);
    const start = vi.fn().mockResolvedValue({ id: "drop", status: "queued" });
    expect(
      await runCommand(
        "source.data.remove",
        { ...TARGET, connection: "catalog_eu" },
        { ...context, runs, drops: { start, startEmpty: vi.fn() } },
      ),
    ).toMatchObject({ ok: true });
    expect(start).toHaveBeenCalledOnce();
  });
  it.each([
    ["source.table.remove", { ...TARGET, table: "eu_prices" }],
    ["source.remove", TARGET],
    ["source.declare", { load: JOB, pii: {} }],
  ])("refuses %s for an existing collision without touching the repo", async (command, input) => {
    const { context, loads, path, yaml, repoDir } = await setup("eu_prices", "prices");
    const declarations = await Promise.all(
      ["catalog", "catalog_eu"].map(async (name) => {
        const dir = join(repoDir, "transform/models/staging", name);
        await mkdir(dir, { recursive: true });
        const file = join(dir, `_${name}__sources.yml`),
          text = `sources: [{name: ${name}, tables: [{name: prices}]}]`;
        await writeFile(file, text);
        return { file, text };
      }),
    );
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    expect(await runCommand(command, input, context)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await readFile(path, "utf8")).toBe(yaml);
    for (const { file, text } of declarations) {
      expect(await readFile(file, "utf8")).toBe(text);
    }
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toEqual(head);
    expect(loads.reload).not.toHaveBeenCalled();
  });
  it("removes only the longer connection when the shorter owns the active run", async () => {
    const { context, loads, repoDir } = await setup("eu_prices", "other");
    const sibling = load(JOB, "catalog"),
      own = load("google_sheets_catalog_eu_other_load", "catalog_eu");
    loads.list.mockResolvedValue([sibling, own]);
    for (const name of ["catalog", "catalog_eu"]) {
      const dir = join(repoDir, "transform/models/staging", name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, `_${name}__sources.yml`),
        `version: 2\nsources: [{name: ${name}, tables: [{name: prices}]}]\n`,
      );
    }
    await commitAll(repoDir, "Set up source declarations");
    const runs = runsWith([
      { id: "r", job: JOB, status: "running", queuedAt: "2026-01-01T00:00:00Z" },
    ]);
    const result = await runCommand(
      "source.remove",
      { ...TARGET, connection: "catalog_eu" },
      { ...context, runs },
    );
    expect(result).toMatchObject({
      ok: true,
      result: { deleted: ["transform/models/staging/catalog_eu/_catalog_eu__sources.yml"] },
    });
    expect(
      await readFile(
        join(repoDir, "transform/models/staging/catalog/_catalog__sources.yml"),
        "utf8",
      ),
    ).toContain("prices");
    expect(loads.reload.mock.calls[0]?.[0].settled([sibling])).toBe(true);
  });

  it("waits for every tab on restoring a rejected source removal", async () => {
    const { context, path, loads, yaml } = await setup("prices", "other");
    const first = load("google_sheets_catalog_targets_load", "catalog"),
      second = load("google_sheets_catalog_prices_load", "catalog"),
      sibling = load("google_sheets_catalog_eu_other_load", "catalog_eu");
    loads.list.mockResolvedValue([sibling, first, second]);
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "code rejected" });
    expect(await runCommand("source.remove", TARGET, context)).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    const restored = loads.reload.mock.calls[1]?.[0].settled;
    expect(restored?.([sibling, second])).toBe(false);
    expect(restored?.([sibling, second, second])).toBe(false);
    expect(restored?.([sibling, first, second])).toBe(true);
    expect(await readFile(path, "utf8")).toBe(yaml);
  });
  it("cannot turn a connection on using a sibling load as proof", async () => {
    const { context, path, loads, settingsDir } = await setup("other", "prices");
    const partial = load("google_sheets_catalog_targets_load", "catalog");
    loads.list.mockResolvedValue([load(JOB, "catalog_eu"), partial]);
    const yaml = JSON.stringify({
      sources: { google_sheets: { catalog_eu: { tables: { prices: TAB } } } },
    });
    await writeFile(path, yaml);
    await mkdir(settingsDir, { recursive: true });
    await writeFile(join(settingsDir, "google_sheets_catalog.json"), "{}");
    const result = await runCommand(
      "source.add",
      { ...TARGET, settings: { tables: { targets: TAB, more: TAB } } },
      context,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await readFile(path, "utf8")).toBe(yaml);
    const sibling = [load(JOB, "catalog_eu")];
    expect(loads.reload.mock.calls[0]?.[0].settled([...sibling, partial])).toBe(false);
    expect(
      loads.reload.mock.calls[0]?.[0].settled([
        ...sibling,
        partial,
        load("google_sheets_catalog_more_load", "catalog"),
      ]),
    ).toBe(true);
    expect(loads.reload.mock.calls[0]?.[0].settled(sibling)).toBe(false);
    expect(loads.reload.mock.calls[1]?.[0].settled([...sibling, partial])).toBe(false);
    expect(loads.reload.mock.calls[1]?.[0].settled(sibling)).toBe(true);
  });
  it.each([true, false])(
    "checks only inheriting tabs for the connection default (all override: %s)",
    async (allOverride) => {
      const { context, path, loads } = await setup("second", "prices");
      const tab = { ...TAB, schedule: { refresh: "weekly" } };
      const original = JSON.stringify({
        sources: {
          google_sheets: {
            catalog: { tables: { first: tab, second: allOverride ? tab : TAB } },
            catalog_eu: { tables: { prices: TAB } },
          },
        },
      });
      await writeFile(path, original);
      const timed = (table: string) => ({
        ...load(`google_sheets_catalog_${table}_load`, "catalog"),
        schedules: [
          {
            name: "refresh",
            title: "Refresh",
            when: "Daily",
            cron: "0 6 * * *",
            on: false,
            cadence: { setting: "schedule.refresh", allowed: ["daily"] },
          },
        ],
      });
      const first = timed("first"),
        second = timed("second"),
        bare = { ...second, schedules: [] };
      loads.list.mockReset().mockResolvedValue([first, second]);
      const result = await runCommand("source.set", { ...TARGET, ...DAILY }, context);
      expect(result.ok).toBe(true);
      expect(parse(await readFile(path, "utf8"))).toMatchObject({
        sources: {
          google_sheets: {
            catalog: {
              schedule: { refresh: "daily" },
              tables: { first: tab, second: allOverride ? tab : TAB },
            },
          },
        },
      });
      const reload = loads.reload.mock.calls[0]?.[0];
      expect(reload?.settled([first, bare])).toBe(allOverride);
      expect(reload?.settled([first, second])).toBe(true);
      expect(JSON.stringify(result).includes("No current tab changed")).toBe(allOverride);
    },
  );
});
