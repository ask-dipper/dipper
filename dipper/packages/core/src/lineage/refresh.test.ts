// What lineage says is set to refresh each table, from its load's schedules or the build after loads.
import { describe, expect, it } from "bun:test";
import type { Load, LoadSchedule } from "../loads/runner.ts";
import { markRefresh } from "./refresh.ts";
import type { LineageNode } from "./schema.ts";

const schedule = (when: string, more: Partial<LoadSchedule> = {}): LoadSchedule => ({
  name: when,
  title: when,
  when,
  cron: "0 * * * *",
  on: true,
  ...more,
});

const load = (name: string, more: Partial<Load> = {}): Load => ({
  name,
  title: name,
  location: "defs.py",
  settings: [],
  schedules: [],
  ...more,
});

const node = (id: string, more: Partial<LineageNode> = {}): LineageNode => ({
  id,
  name: id,
  title: id,
  layer: "model",
  group: "Models",
  ...more,
});

function refreshOf(shown: LineageNode, ...loads: readonly Load[]) {
  const nodes = new Map([[shown.id, shown]]);
  markRefresh(nodes, new Map(loads.map((each) => [each.name, each])));
  return nodes.get(shown.id)?.refresh;
}

const raw = node("raw:orders", { layer: "raw", load: "orders_load" });
const afterLoads = (on: boolean) =>
  load("dbt_build", { sensors: [{ name: "after", title: "After loads", on }] });

describe("markRefresh", () => {
  it.each([
    ["its schedules", [schedule("Every 15 minutes")], "schedule", true, ["Every 15 minutes"]],
    [
      "only the schedules that are on",
      [schedule("Hourly"), schedule("Daily at 6:00 AM", { on: false })],
      "schedule",
      true,
      ["Hourly"],
    ],
    [
      "a schedule that is off, and no audit that waits on it",
      [
        schedule("Hourly", { on: false, role: "refresh" }),
        schedule("Weekly", { role: "weekly_audit" }),
      ],
      "schedule",
      false,
      ["Hourly", "Weekly"],
    ],
    ["that nothing starts it", [], "by_hand", false, []],
  ] as const)("gives a raw table %s", (_, schedules, rule, on, when) => {
    expect(refreshOf(raw, load("orders_load", { schedules: [...schedules] }))).toEqual({
      rule,
      on,
      when: [...when],
    });
  });

  it("calls a model automatic, on only while builds follow loads", () => {
    expect(refreshOf(node("model:sales"), afterLoads(true))).toMatchObject({
      rule: "automatic",
      on: true,
    });
    expect(refreshOf(node("model:sales"), afterLoads(false))).toMatchObject({ on: false });
    expect(refreshOf(node("model:sales"), load("dbt_build"))).toMatchObject({ rule: "by_hand" });
  });

  it("uses a model's own job where another one builds it", () => {
    const own = node("model:sales", { dagster: { key: "sales", job: "marts" } });
    const marts = load("marts", { schedules: [schedule("Hourly")] });
    expect(refreshOf(own, afterLoads(true), marts)).toMatchObject({ when: ["Hourly"] });
    expect(refreshOf(own, afterLoads(true))).toBeUndefined();
  });

  it("says nothing of what it can't know, or of what has no build", () => {
    expect(refreshOf(raw)).toBeUndefined();
    expect(refreshOf(node("model:sales"))).toBeUndefined();
    expect(refreshOf(node("cube:orders", { layer: "cube" }), afterLoads(true))).toBeUndefined();
    const nodes = new Map([[raw.id, raw]]);
    markRefresh(nodes, undefined);
    expect(nodes.get(raw.id)).toEqual(raw);
  });
});
