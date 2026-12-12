// The Home mirror's DuckDB file: it keeps tiles across a restart, by metric, days, and day.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { duckdbMirror } from "./home-mirror.ts";
import { daysKey, memoryMirror, type HomeMirror, type MirroredTile } from "../home/mirror/store.ts";

const tile = (value: number): MirroredTile => ({
  result: {
    columns: [{ name: "sales.net_revenue", title: "Net revenue", type: "number" }],
    current: {
      dates: { match: "in", periods: [{ first: "2026-11-11", last: "2026-11-17" }] },
      rows: [{ "sales.net_revenue": value }],
      truncated: false,
    },
    comparison: null,
    note: null,
    trend: { current: [value, null], previous: [] },
  },
  asOf: "2026-11-18T13:00:00Z",
  date: "sales.happened_at",
});

const REVENUE = { metric: "sales.net_revenue", range: undefined, today: "2026-11-18" };
const WEEKS = { ...REVENUE, range: { unit: "week", count: 4, current: true } } as const;

/** Keeps, replaces, and prunes tiles, and reads each step back. */
async function play(mirror: HomeMirror): Promise<unknown> {
  const never = await mirror.get(REVENUE);
  const neverRefreshed = await mirror.refreshedAt();
  await mirror.put(REVENUE, tile(1), "2026-11-18T05:00:00.000Z");
  await mirror.put(REVENUE, tile(2), "2026-11-18T06:00:00.000Z");
  await mirror.put(WEEKS, tile(3), "2026-11-18T06:00:00.000Z");
  await mirror.put({ ...REVENUE, today: "2026-11-17" }, tile(4), "2026-11-17T06:00:00.000Z");
  await mirror.markRefreshed("2026-11-17T06:00:00.000Z");
  await mirror.markRefreshed("2026-11-18T06:00:00.000Z");
  await mirror.prune("2026-11-18");
  return {
    never,
    neverRefreshed,
    replaced: await mirror.get(REVENUE),
    weeks: await mirror.get(WEEKS),
    otherMetric: await mirror.get({ ...REVENUE, metric: "orders.count" }),
    pruned: await mirror.get({ ...REVENUE, today: "2026-11-17" }),
    refreshedAt: await mirror.refreshedAt(),
  };
}

const PLAYED = {
  never: undefined,
  neverRefreshed: undefined,
  replaced: tile(2),
  weeks: tile(3),
  otherMetric: undefined,
  pruned: undefined,
  refreshedAt: "2026-11-18T06:00:00.000Z",
};

describe("the Home mirror", () => {
  it("names the days a tile covers", () => {
    expect(daysKey(undefined)).toBe("7d");
    expect(daysKey({ unit: "week", count: 4, current: false })).toBe("4w");
    expect(daysKey({ unit: "month", count: 12, current: true })).toBe("12m+");
  });

  it("keeps tiles in memory", async () => {
    expect(await play(memoryMirror())).toEqual(PLAYED);
  });

  it("runs local lookups on one thread without outside access and releases both handles on failure", async () => {
    const open = vi.spyOn(DuckDBInstance, "create");
    const disconnect = vi.spyOn(DuckDBConnection.prototype, "closeSync");
    const close = vi.spyOn(DuckDBInstance.prototype, "closeSync");
    vi.spyOn(DuckDBConnection.prototype, "run").mockRejectedValueOnce(new Error("No space"));
    expect((await rejectionOf(duckdbMirror(":memory:"))).message).toMatch("No space");
    expect(disconnect).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(
      ":memory:",
      expect.objectContaining({ threads: "1", enable_external_access: "false" }),
    );
  });

  it("keeps tiles in a DuckDB file, as memory does, and across a restart", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "dipper-mirror-")), "home-mirror.duckdb");
    const mirror = await duckdbMirror(path);
    expect(await play(mirror)).toEqual(PLAYED);
    mirror.close();
    const reopened = await duckdbMirror(path);
    expect(await reopened.get(REVENUE)).toEqual(tile(2));
    expect(await reopened.refreshedAt()).toBe("2026-11-18T06:00:00.000Z");
    reopened.close();
  });
});
