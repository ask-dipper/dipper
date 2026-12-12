import { describe, expect, it } from "bun:test";
import type { UsageEvent } from "./events.ts";
import { memoryUsage } from "./memory.ts";
import { dayOf } from "./rollup.ts";

function event(at: string): UsageEvent {
  return {
    at,
    command: "app.get",
    person: "sam@acme.com",
    surface: "web",
    app: "weekly-sales",
    ms: 5,
    ok: true,
  };
}

describe("the rollup in memory", () => {
  it("keeps the events of the last 90 days, and drops older ones only by whole days", async () => {
    const usage = memoryUsage();
    await usage.insert(event("2026-08-19T23:59:59.999Z"));
    await usage.insert(event("2026-08-20T00:00:00.000Z"));
    await usage.insert(event("2026-11-18T01:00:00.000Z"));
    await usage.rollUp("2026-11-18");
    expect(usage.events().map(({ at }) => at)).toEqual([
      "2026-08-20T00:00:00.000Z",
      "2026-11-18T01:00:00.000Z",
    ]);
  });
});

describe("dayOf", () => {
  it("splits days at midnight UTC, whatever offset an instant is written with", () => {
    expect(dayOf("2026-11-17T20:30:00.000-05:00")).toBe("2026-11-18");
  });
});
