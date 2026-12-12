// home.mirror.refresh and the refresh behind it, with a fake Cube for the model and the numbers.
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { Context, Surface } from "../command.ts";
import { refreshHomeMirror, refreshIsDue } from "../home/mirror/refresh.ts";
import { memoryMirror, type HomeMirror } from "../home/mirror/store.ts";
import { listCommands, runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";
import { clientRepo, failed } from "./client-repo.ts";

const fake = fakeCube();
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(false);
});

beforeEach(() => {
  fake.cubeMeta.clear();
  // Neither cube names its sources, so a tile is four loads and no read of coverage.
  fake.cubeMeta.set("orders", { date: "ordered_at" });
  fake.cubeMeta.set("margins", { date: "happened_at" });
  fake.members.clear();
  fake.members.set("marketing", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
    { name: "orders.plain", kind: "measure", shortTitle: "Plain" },
  ]);
  fake.members.set("finance", [
    { name: "margins.gross_margin", kind: "measure", shortTitle: "Gross margin" },
    { name: "margins.happened_at", kind: "dimension", type: "time" },
  ]);
});

/** Cube's reply to any load: no rows. */
const empty = (): Record<string, unknown> => ({
  annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
  data: [],
});

/** Enough replies for this many tiles. */
function queueTiles(count: number): void {
  for (let load = 0; load < count * 4; load += 1) {
    fake.replies.push(empty);
  }
}

const TODAY = "2026-11-18";
const WEEKS = { unit: "week", count: 4, current: false } as const;

/** A person on a client whose Home names orders, a metric nobody can read, and one with no date. */
const contextOf = (email: string, homeMirror?: HomeMirror): Context => ({
  ...fake.as(email, repoDir),
  homeMetrics: ["orders.count", "sales.gone"],
  homeChoices: memoryHomeMetrics(),
  ...(homeMirror === undefined ? {} : { homeMirror }),
});

describe("refreshHomeMirror", () => {
  it("reads the client's tiles and each person's, once each, as every group", async () => {
    const homeMirror = memoryMirror();
    const context = contextOf("omar@acme.com", homeMirror);
    // Sam's metric over the default days, Ana's days over the client's metrics, and Li's both.
    await context.homeChoices?.set("sam@acme.com", ["margins.gross_margin"], "");
    await context.homeChoices?.setRange("ana@acme.com", WEEKS, "");
    await context.homeChoices?.set("li@acme.com", ["margins.gross_margin", "orders.count"], "");
    await context.homeChoices?.setRange("li@acme.com", WEEKS, "");
    await homeMirror.put(
      { metric: "orders.count", range: undefined, today: "2026-11-17" },
      {
        result: {
          columns: [],
          current: { dates: null, rows: [], truncated: false },
          comparison: null,
          note: null,
          trend: { current: [], previous: [] },
        },
        asOf: null,
        date: "orders.ordered_at",
      },
      "",
    );
    queueTiles(4);
    expect(await refreshHomeMirror({ ...context, homeMirror })).toEqual({
      tiles: 4,
      failed: 0,
    });
    expect(fake.queries).toHaveLength(16);
    for (const metric of ["orders.count", "margins.gross_margin"]) {
      for (const range of [undefined, WEEKS]) {
        expect(await homeMirror.get({ metric, range, today: TODAY })).toMatchObject({
          asOf: null,
        });
      }
    }
    // Yesterday's tile is gone, and the refresh is marked at the time it started.
    expect(
      await homeMirror.get({ metric: "orders.count", range: undefined, today: "2026-11-17" }),
    ).toBeUndefined();
    expect(await homeMirror.refreshedAt()).toBe("2026-11-18T14:00:00.000Z");
  });

  it("counts a tile Cube can't answer, and still reads the rest", async () => {
    const homeMirror = memoryMirror();
    const context = contextOf("omar@acme.com", homeMirror);
    await context.homeChoices?.set("sam@acme.com", ["margins.gross_margin"], "");
    // The first tile's four loads fail, with no reply queued for them.
    fake.replies.push({ error: "boom" }, { error: "boom" }, { error: "boom" }, { error: "boom" });
    queueTiles(1);
    const refreshed = await refreshHomeMirror({ ...context, homeMirror });
    expect(refreshed).toEqual({ tiles: 1, failed: 1 });
  });
});

describe("refreshIsDue", () => {
  const schedule = { cron: "0 6 * * *", timezone: "America/New_York" };

  it("is due for a mirror never refreshed, and after each time on the schedule", async () => {
    const mirror = memoryMirror();
    const at = async (time: string) => refreshIsDue(mirror, schedule, new Date(time));
    expect(await at("2026-11-18T03:00:00.000Z")).toBe(true);
    await mirror.markRefreshed("2026-11-18T03:00:00.000Z");
    // 6 a.m. in New York is 11:00 UTC.
    expect(await at("2026-11-18T10:59:00.000Z")).toBe(false);
    expect(await at("2026-11-18T11:00:00.000Z")).toBe(true);
    await mirror.markRefreshed("2026-11-18T11:00:00.000Z");
    expect(await at("2026-11-18T23:00:00.000Z")).toBe(false);
    expect(await at("2026-11-19T12:30:00.000Z")).toBe(true);
  });
});

describe("home.mirror.refresh", () => {
  it("is offered to Dipper's own agent, and not to Claude or ChatGPT", () => {
    const names = (surface: Surface): string[] =>
      listCommands({ ...contextOf("omar@acme.com", memoryMirror()), surface }).map(
        ({ name }) => name,
      );
    expect(names({ name: "chat" })).toContain("home.mirror.refresh");
    expect(names({ name: "mcp", scope: "write" })).not.toContain("home.mirror.refresh");
  });

  it("tells home.metric.list who can refresh: an admin or a developer, where a mirror is kept", async () => {
    const canRefresh = async (context: Context): Promise<unknown> => {
      const listed = await runCommand("home.metric.list", {}, context);
      return listed.ok ? listed.result : listed.error;
    };
    for (const email of ["omar@acme.com", "nia@acme.com"]) {
      expect(await canRefresh(contextOf(email, memoryMirror()))).toMatchObject({
        canRefresh: true,
      });
    }
    expect(await canRefresh(contextOf("ana@acme.com", memoryMirror()))).toMatchObject({
      canRefresh: false,
    });
    expect(await canRefresh(contextOf("omar@acme.com"))).toMatchObject({
      canRefresh: false,
    });
  });

  it("refreshes the mirror for a developer and for an admin", async () => {
    for (const email of ["omar@acme.com", "nia@acme.com"]) {
      queueTiles(1);
      expect(await runCommand("home.mirror.refresh", {}, contextOf(email, memoryMirror()))).toEqual(
        { ok: true, result: { tiles: 1, failed: 0 } },
      );
    }
  });

  it("is refused for anyone else, and where no mirror is kept", async () => {
    expect(
      await runCommand("home.mirror.refresh", {}, contextOf("ana@acme.com", memoryMirror())),
    ).toEqual(
      failed("forbidden", "home.mirror.refresh needs the developer role or higher, an admin."),
    );
    expect(await runCommand("home.mirror.refresh", {}, contextOf("omar@acme.com"))).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(fake.queries).toEqual([]);
  });
});
