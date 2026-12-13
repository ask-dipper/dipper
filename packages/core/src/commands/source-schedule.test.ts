import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { messageOf, setUp } from "../test/sources.ts";
import { logOf } from "./client-repo.ts";

const YAML = `version: 1
client: acme
# Sources the brand loads.
sources:
  shopify_orders:
    schedule:
      start: "2026-01-01T00:00:00Z"
      refresh: hourly
  # Email, by hand for now.
  klaviyo:
`;

const BARE: Load = {
  name: "klaviyo_load",
  title: "Klaviyo",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const TIMED: Load = {
  ...BARE,
  schedules: [
    {
      name: "klaviyo_schedule",
      title: "Schedule",
      when: "Weekly",
      cron: "0 6 * * 0",
      on: false,
      cadence: { setting: "sources.klaviyo.schedule.refresh", allowed: ["daily", "weekly"] },
    },
  ],
};

/** A client whose klaviyo is on with no schedule, and a Dagster that shows one after a reload. */
async function withBareKlaviyo(reloaded?: Parameters<typeof setUp>[1], yaml = YAML) {
  const made = await setUp("omar@acme.com", reloaded);
  await writeFile(join(made.repoDir, "client.yaml"), yaml);
  made.loads.list.mockReset();
  made.loads.list.mockResolvedValueOnce([BARE]);
  made.loads.list.mockResolvedValue(reloaded?.ok === false ? [BARE] : [TIMED]);
  return made;
}

const ADD = { source: "klaviyo", cadence: "weekly", start: "2026-11-01T00:00:00Z" };

describe("source.schedule.add", () => {
  it("uses the current whole second when the source takes a start and none is given", async () => {
    const { context, clientYaml } = await withBareKlaviyo();
    const result = await runCommand(
      "source.schedule.add",
      { source: "klaviyo", cadence: "weekly" },
      {
        ...context,
        now: () => new Date("2026-11-01T07:15:23.987Z"),
      },
    );
    expect(result.ok).toBe(true);
    expect(await clientYaml()).toContain('start: "2026-11-01T07:15:23Z"\n      refresh: weekly');
  });

  it("keeps edits made while Dagster lists the loads and never reloads a stale schedule", async () => {
    const { context, loads, repoDir, clientYaml } = await withBareKlaviyo();
    const concurrent = `${YAML}# Another edit\n`;
    loads.list.mockReset().mockImplementationOnce(async () => {
      await writeFile(join(repoDir, "client.yaml"), concurrent);
      return [BARE];
    });
    const result = await runCommand("source.schedule.add", ADD, context);
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await clientYaml()).toBe(concurrent);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("adds the schedule under the source as the person, and Dagster lists it switched off", async () => {
    const { context, clientYaml, repoDir } = await withBareKlaviyo();
    const added = await runCommand("source.schedule.add", ADD, context);
    expect(added).toMatchObject({
      ok: true,
      result: {
        source: "klaviyo",
        wrote: 'klaviyo:\n  schedule:\n    start: "2026-11-01T00:00:00Z"\n    refresh: weekly',
        load: { name: "klaviyo_load", schedules: [{ name: "klaviyo_schedule", on: false }] },
      },
    });
    const text = await clientYaml();
    expect(text).toContain("# Email, by hand for now.");
    expect(text).toContain(
      '  klaviyo:\n    schedule:\n      start: "2026-11-01T00:00:00Z"\n      refresh: weekly\n',
    );
    expect(text).toContain("refresh: hourly");
    expect((await logOf(repoDir))[0]).toContain("Give klaviyo a schedule, weekly");
  });

  it("keeps the source's other settings", async () => {
    const yaml = YAML.replace("  klaviyo:\n", "  klaviyo: {}\n");
    const { context, clientYaml } = await withBareKlaviyo(undefined, yaml);
    const added = await runCommand("source.schedule.add", ADD, context);
    expect(added).toMatchObject({ ok: true });
    expect(await clientYaml()).toContain("refresh: weekly");
  });

  it("takes the schedule back out when Dagster can't load it", async () => {
    const { context, clientYaml } = await withBareKlaviyo({ ok: false, reason: "bad start" });
    const added = await runCommand("source.schedule.add", ADD, context);
    expect(added).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(added)).toContain("bad start");
    const text = await clientYaml();
    expect(text).toContain("klaviyo:");
    expect(text).not.toContain("weekly");
  });

  it("refuses a cadence the lane doesn't allow and a bad start, before it writes", async () => {
    const { context, clientYaml, loads } = await withBareKlaviyo();
    const fast = await runCommand("source.schedule.add", { ...ADD, cadence: "hourly" }, context);
    expect(fast).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const bad = await runCommand("source.schedule.add", { ...ADD, start: "nope" }, context);
    expect(messageOf(bad)).toMatch(/^client\.yaml's sources\.klaviyo\.schedule\.start /u);
    expect(await clientYaml()).not.toContain("weekly");
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("refuses a source with a schedule already, and one that is off", async () => {
    const { context } = await setUp();
    const has = await runCommand(
      "source.schedule.add",
      { source: "shopify_orders", cadence: "daily" },
      context,
    );
    expect(has).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(has)).toContain("load.cadence.set");
    const off = await runCommand("source.schedule.add", ADD, context);
    expect(off).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(off)).toContain("source.add");
  });

  it("is for admins and developers", async () => {
    const { context } = await setUp("sam@acme.com");
    const added = await runCommand("source.schedule.add", ADD, context);
    expect(added).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
