import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "bun:test";
import { CommandError } from "../errors.ts";
import type { LoadHistories, LoadHistory } from "../loads/history.ts";
import { runCommand } from "../registry.ts";
import { setUp } from "../test/sources.ts";
import { logOf } from "./client-repo.ts";

const LOAD = "shopify_orders_dlt_load";
const OLD = "2026-11-01";
const ASK = { load: LOAD, from: "2026-01-01" };
const BASE = `version: 1\nclient: acme\nsources:\n  shopify_orders:\n    # Keep the daily load as it is.\n    schedule: {refresh: daily}\n    history_start: "${OLD}"\n`;

function history(first: string): LoadHistory {
  return {
    load: LOAD,
    days: { first, last: "2026-11-28", perRun: 7, loaded: 1, missingDays: 27, missing: [] },
    historyLoads: [],
  };
}

async function setup(email?: string) {
  const made = await setUp(email);
  await writeFile(join(made.repoDir, "client.yaml"), BASE);
  const read = vi.fn<LoadHistories["read"]>().mockResolvedValue(history(OLD));
  const start = vi.fn<LoadHistories["start"]>();
  return {
    ...made,
    read,
    start,
    context: { ...made.context, histories: { read, get: vi.fn(), start, cancel: vi.fn() } },
  };
}

it("extends the date through Dagster without starting a backfill or touching the schedule", async () => {
  const { context, clientYaml, loads, read, start, repoDir } = await setup();
  read.mockResolvedValueOnce(history(OLD)).mockResolvedValue(history(ASK.from));
  expect(await runCommand("load.history.extend", ASK, context)).toMatchObject({
    ok: true,
    result: { days: { first: ASK.from } },
  });
  expect(await clientYaml()).toContain(`history_start: "${ASK.from}"`);
  expect(await clientYaml()).toContain("refresh: daily");
  expect(await clientYaml()).toContain("# Keep the daily load as it is.");
  expect((await logOf(repoDir))[0]).toContain(`Extend shopify_orders history to ${ASK.from}`);
  expect(loads.list).toHaveBeenCalledWith(context.signal, LOAD);
  expect(loads.reload).toHaveBeenCalledOnce();
  const [until] = loads.reload.mock.calls[0] ?? [];
  expect(until).toMatchObject({ location: "ingestion", only: LOAD });
  expect(until?.settled([])).toBe(false);
  const listed = await loads.list();
  expect(until?.settled(listed)).toBe(true);
  expect(until?.settled(listed.filter(({ name }) => name !== LOAD))).toBe(false);
  expect(start).not.toHaveBeenCalled();
  expect(loads.switchSchedule).not.toHaveBeenCalled();
});

it("restores the original file when Dagster still exposes the old range", async () => {
  const { context, clientYaml, loads, read } = await setup();
  expect(await runCommand("load.history.extend", ASK, context)).toMatchObject({
    ok: false,
    error: { code: "upstream" },
  });
  expect(await clientYaml()).toBe(BASE);
  expect(loads.reload.mock.calls.map(([until]) => until.only)).toEqual([LOAD, LOAD]);
  // Read the original day, verify the edit, then verify the rollback.
  expect(read).toHaveBeenCalledTimes(3);
});

it("restores the original settings if the range cannot be read after reload", async () => {
  const { context, clientYaml, loads, read } = await setup();
  read
    .mockResolvedValueOnce(history(OLD))
    .mockRejectedValueOnce(new CommandError("upstream", "Range unavailable"));
  const result = await runCommand("load.history.extend", ASK, context);
  if (result.ok) {
    throw new Error("Expected the extension to fail without a verified range.");
  }
  expect(result.error.code).toBe("upstream");
  expect(result.error.message).toContain("Range unavailable");
  expect(await clientYaml()).toBe(BASE);
  expect(loads.reload).toHaveBeenCalledTimes(2);
});

it.each(["2026-11-02", "2026-02-30"])("refuses %s without writing or reloading", async (from) => {
  const { context, clientYaml, loads } = await setup();
  expect(await runCommand("load.history.extend", { ...ASK, from }, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await clientYaml()).toBe(BASE);
  expect(loads.reload).not.toHaveBeenCalled();
});

it("allows an extension to the retained date but refuses any day before it", async () => {
  const { context, clientYaml, loads, read, repoDir } = await setup();
  const floor = "2026-07-01";
  const withFloor = `${BASE}    retain_from: "${floor}"\n`;
  await writeFile(join(repoDir, "client.yaml"), withFloor);
  const refused = await runCommand("load.history.extend", ASK, context);
  if (refused.ok) {
    throw new Error("expected a refusal before the cutoff");
  }
  expect(refused.error.code).toBe("invalid_input");
  expect(refused.error.message).toContain(floor);
  expect(await clientYaml()).toBe(withFloor);
  expect(loads.reload).not.toHaveBeenCalled();

  read.mockResolvedValueOnce(history(OLD)).mockResolvedValue(history(floor));
  expect(
    await runCommand("load.history.extend", { load: LOAD, from: floor }, context),
  ).toMatchObject({
    ok: true,
    result: { days: { first: floor }, retainFrom: floor, canExtend: false },
  });
  expect(await runCommand("load.history", { load: LOAD }, context)).toMatchObject({
    ok: true,
    result: { retainFrom: floor, canExtend: false },
  });
});

it("rechecks the saved cutoff if it moves while the load is being located", async () => {
  const { context, clientYaml, loads, repoDir } = await setup();
  const changed = `${BASE}    retain_from: "2026-07-01"\n`;
  const available = await loads.list();
  loads.list.mockImplementationOnce(async () => {
    await writeFile(join(repoDir, "client.yaml"), changed);
    return available;
  });
  expect(await runCommand("load.history.extend", ASK, context)).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: "Choose a day on or after the cutoff, 2026-07-01." },
  });
  expect(await clientYaml()).toBe(changed);
  expect(loads.reload).not.toHaveBeenCalled();
});

it("waits for an active backfill rather than changing its range", async () => {
  const { context, clientYaml, loads, read } = await setup();
  read.mockResolvedValue({
    ...history(OLD),
    historyLoads: [
      {
        id: "acme-backfill",
        status: "running",
        from: OLD,
        to: "2026-11-20",
        days: 20,
        loaded: 2,
        failed: 0,
        canceled: 0,
        startedAt: "2026-11-28T00:00:00Z",
      },
    ],
  });
  expect(await runCommand("load.history.extend", ASK, context)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await clientYaml()).toBe(BASE);
  expect(loads.reload).not.toHaveBeenCalled();
});

it("offers the edit only to a Developer with a matching client setting", async () => {
  const developer = await setup();
  const viewer = await setup("sam@acme.com");
  const input = { load: LOAD };
  expect(await runCommand("load.history", input, developer.context)).toMatchObject({
    ok: true,
    result: { canExtend: true },
  });
  expect(await runCommand("load.history", input, viewer.context)).toEqual({
    ok: true,
    result: history(OLD),
  });
  expect(await runCommand("load.history.extend", ASK, viewer.context)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});
