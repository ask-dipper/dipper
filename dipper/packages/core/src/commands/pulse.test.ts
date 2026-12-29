// Phone Pulse commands (concept/phone.md#pulse): syncing with desktop Home, customizing metrics
// and 7d/30d windows, reading via the Home mirror, and refreshing both windows in the mirror.
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { refreshHomeMirror } from "../home/mirror/refresh.ts";
import { daysKey, type HomeMirror, type MirroredTile } from "../home/mirror/store.ts";
import { PULSE_RANGES } from "../home/pulse-schema.ts";
import { memoryPulseStore } from "../home/pulse-store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

function memoryMirror(): HomeMirror & { readonly keys: () => string[] } {
  const tiles = new Map<string, MirroredTile>();
  let refreshedAt: string | undefined;
  const id = (metric: string, range: Parameters<typeof daysKey>[0], today: string) =>
    `${metric}|${daysKey(range)}|${today}`;
  return {
    get: async ({ metric, range, today }) => Promise.resolve(tiles.get(id(metric, range, today))),
    put: async ({ metric, range, today }, tile) => {
      tiles.set(id(metric, range, today), tile);
      await Promise.resolve();
    },
    prune: async () => Promise.resolve(),
    refreshedAt: async () => Promise.resolve(refreshedAt),
    markRefreshed: async (at) => {
      refreshedAt = at;
      await Promise.resolve();
    },
    close: () => {
      tiles.clear();
    },
    keys: () => [...tiles.keys()].toSorted(),
  };
}

function setupCube() {
  fake.replies.length = 0;
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number", meta: { better: "higher" } },
    { name: "orders.net_revenue", kind: "measure", type: "number", meta: { better: "higher" } },
    { name: "orders.aov", kind: "measure", type: "number", meta: { better: "higher" } },
    { name: "orders.placed", kind: "dimension", type: "time" },
    { name: "undated.total", kind: "measure", type: "number" },
  ]);
  fake.cubeMeta.set("orders", { date: "placed" });
  return fake;
}

async function setupContext(extra: Partial<Context>) {
  const repoDir = await clientRepo(false);
  const run = async (email: string, name: string, input: unknown) =>
    runCommand(name, input, { ...contextIn(repoDir, email, fake.cube), ...extra });
  return { repoDir, run };
}

describe("pulse.get and pulse.set", () => {
  it("defaults to sync_home and 7d, mirroring desktop Home metrics", async () => {
    setupCube();
    const { run } = await setupContext({
      homeMetrics: ["orders.net_revenue", "orders.count"],
      homeDesks: memoryHomeDesks(),
      pulse: memoryPulseStore(),
    });

    const initial = await run("sam@acme.com", "pulse.get", {});
    expect(initial).toMatchObject({
      ok: true,
      result: {
        mode: "sync_home",
        period: "7d",
        canChoose: true,
        metrics: [{ name: "orders.net_revenue" }, { name: "orders.count" }],
      },
    });
  });

  it("switches to custom metrics, persists 30d, and re-syncs with Home", async () => {
    setupCube();
    const { run } = await setupContext({
      homeMetrics: ["orders.net_revenue", "orders.count"],
      homeDesks: memoryHomeDesks(),
      pulse: memoryPulseStore(),
    });

    const custom = await run("sam@acme.com", "pulse.set", {
      metrics: ["orders.aov", "orders.count"],
      period: "30d",
    });
    expect(custom).toMatchObject({
      ok: true,
      result: {
        mode: "custom",
        period: "30d",
        metrics: [{ name: "orders.aov" }, { name: "orders.count" }],
      },
    });

    const resynced = await run("sam@acme.com", "pulse.set", { mode: "sync_home" });
    expect(resynced).toMatchObject({
      ok: true,
      result: {
        mode: "sync_home",
        period: "30d",
        metrics: [{ name: "orders.net_revenue" }, { name: "orders.count" }],
      },
    });
  });

  it("refuses metrics on cubes without a date", async () => {
    setupCube();
    const { run } = await setupContext({
      homeMetrics: ["orders.count"],
      homeDesks: memoryHomeDesks(),
      pulse: memoryPulseStore(),
    });

    const bad = await run("sam@acme.com", "pulse.set", { metrics: ["undated.total"] });
    expect(bad).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("refuses passing metrics alongside mode: sync_home", async () => {
    setupCube();
    const { run } = await setupContext({
      homeMetrics: ["orders.count"],
      homeDesks: memoryHomeDesks(),
      pulse: memoryPulseStore(),
    });

    const conflict = await run("sam@acme.com", "pulse.set", {
      mode: "sync_home",
      metrics: ["orders.count"],
    });
    expect(conflict).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("copies Home metrics when switching to custom mode without specifying metrics", async () => {
    setupCube();
    const { run } = await setupContext({
      homeMetrics: ["orders.net_revenue", "orders.count"],
      homeDesks: memoryHomeDesks(),
      pulse: memoryPulseStore(),
    });

    const switched = await run("sam@acme.com", "pulse.set", { mode: "custom" });
    expect(switched).toMatchObject({
      ok: true,
      result: {
        mode: "custom",
        period: "7d",
        metrics: [{ name: "orders.net_revenue" }, { name: "orders.count" }],
      },
    });
  });
});

describe("pulse.metric.run and Home mirror refresh", () => {
  it("reads 7d and 30d from the Home mirror and refreshes custom Pulse metrics", async () => {
    setupCube();
    const mirror = memoryMirror();
    const homeDesks = memoryHomeDesks();
    const pulse = memoryPulseStore();
    await pulse.set(
      "sam@acme.com",
      { mode: "custom", period: "30d", metrics: ["orders.aov"] },
      "2026-11-24T12:00:00Z",
    );

    const answer = (query: unknown) => {
      const asked = JSON.stringify(query);
      const byDay = asked.includes("granularity");
      const measure = asked.includes("orders.aov") ? "orders.aov" : "orders.count";
      return {
        annotation: {
          measures: { [measure]: { title: measure, type: "number", meta: { better: "higher" } } },
          dimensions: {},
          timeDimensions: byDay
            ? { "orders.placed.day": { title: "Placed", type: "time", granularity: "day" } }
            : {},
        },
        data: byDay ? [] : [{ [measure]: 120 }],
      };
    };
    for (let i = 0; i < 16; i += 1) {
      fake.replies.push(answer);
    }

    const { repoDir, run } = await setupContext({
      homeMetrics: ["orders.count"],
      homeDesks,
      pulse,
      homeMirror: mirror,
      now: () => new Date("2026-11-24T12:00:00Z"),
    });

    const refreshed = await refreshHomeMirror({
      cube: fake.cube,
      repoDir,
      timezone: "America/New_York",
      weekStart: "monday",
      now: () => new Date("2026-11-24T12:00:00Z"),
      homeMetrics: ["orders.count"],
      homeDesks,
      pulse,
      homeMirror: mirror,
    });

    expect(refreshed).toEqual({ tiles: 4, failed: 0 });
    expect(mirror.keys()).toEqual(
      [
        `orders.count|${daysKey(PULSE_RANGES["7d"])}|2026-11-24`,
        `orders.count|${daysKey(PULSE_RANGES["30d"])}|2026-11-24`,
        `orders.aov|${daysKey(PULSE_RANGES["7d"])}|2026-11-24`,
        `orders.aov|${daysKey(PULSE_RANGES["30d"])}|2026-11-24`,
      ].toSorted(),
    );

    const reading = await run("sam@acme.com", "pulse.metric.run", {
      metric: "orders.aov",
      period: "30d",
    });
    expect(reading).toMatchObject({ ok: true });
  });
});
