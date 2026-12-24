import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import { AppOp } from "../ops/schema.ts";
import { Component } from "./index.ts";

const summary = { id: "brief", type: "dynamic_summary", prompt: "What changed?" };

describe("dynamic summaries", () => {
  it("takes just a prompt, or a scope and settings for this summary", () => {
    expect(Value.Check(Component, summary)).toBe(true);
    for (const context of ["app", "section", ["orders", "returns"]]) {
      const component = {
        ...summary,
        prompt: "x".repeat(4000),
        context,
        screenshots: true,
        fixed: { channel: "Store", range: null },
      };
      expect(Value.Check(AppOp, { op: "component.add", component })).toBe(true);
    }
  });

  it("needs a nonblank, bounded prompt and a distinct, nonempty selection", () => {
    for (const invalid of [
      { prompt: " \n " },
      { prompt: "x".repeat(4001) },
      { context: [] },
      { context: ["orders", "orders"] },
      { context: "orders" },
      { dataset: "orders" },
    ]) {
      expect(Value.Check(Component, { ...summary, ...invalid })).toBe(false);
    }
  });

  it("accepts each refresh rule, including midnight and the end of the week", () => {
    for (const refresh of [
      { kind: "manual" },
      { kind: "freshness" },
      { kind: "interval", unit: "hours", every: 1 },
      { kind: "interval", unit: "days", every: 365, time: "00:00" },
      { kind: "daily", time: "08:30" },
      { kind: "weekly", weekday: 0, time: "08:30" },
      { kind: "weekly", weekday: 6, time: "23:59" },
    ]) {
      expect(Value.Check(Component, { ...summary, refresh })).toBe(true);
    }
  });

  it("rejects incomplete, ambiguous and out-of-range schedules", () => {
    for (const refresh of [
      { kind: "manual", time: "09:00" },
      { kind: "interval", unit: "hours", every: 1, time: "09:00" },
      { kind: "interval", unit: "hours", every: 0 },
      { kind: "interval", unit: "hours", every: 1.5 },
      { kind: "interval", unit: "days", every: 2 },
      { kind: "interval", unit: "days", every: 366, time: "09:00" },
      { kind: "daily", time: "9:00" },
      { kind: "daily", time: "24:00" },
      { kind: "daily", time: "23:60" },
      { kind: "weekly", time: "09:00" },
      { kind: "weekly", weekday: 7, time: "09:00" },
    ]) {
      expect(Value.Check(Component, { ...summary, refresh })).toBe(false);
    }
  });
});
