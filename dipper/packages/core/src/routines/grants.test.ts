// Which commands a routine may hold permission for (concept/routines.md). One that isn't listed
// can't be granted, and each target keeps its saved form, since a stored grant matches only by that text.
import { describe, expect, it } from "bun:test";
import { asksFirst } from "../asks.ts";
import { commands } from "../registry.ts";
import {
  addRoutineGrant,
  grantMatches,
  grantTargetOf,
  isGrantable,
  ROUTINE_GRANT_POLICY,
} from "./grants.ts";

it("lists only commands that exist and ask first, and web.read", () => {
  const asking = new Set(
    commands
      .filter((each) => asksFirst(each, {}) || asksFirst(each, { replace: true }))
      .map(({ name }) => name),
  );
  const listed = Object.keys(ROUTINE_GRANT_POLICY);
  expect(listed.filter((name) => !asking.has(name))).toEqual(["web.read"]);
});

describe("a longer run", () => {
  const longer = { pastLimit: true };
  const NAMED = { name: "workspace.forecast", ...longer };

  it("can be allowed for one function or dataset, or for all a routine's queries or scripts", () => {
    expect(grantTargetOf("function.run", NAMED)).toEqual({
      target: "limit:workspace.forecast",
      label: "Run workspace.forecast for up to 1 hour",
    });
    expect(grantTargetOf("dataset.run", { app: "sales", dataset: "orders", ...longer })).toEqual({
      target: "limit:sales:orders",
      label: "Run sales orders for up to 10 minutes",
    });
    expect(grantTargetOf("query.run", { measures: ["orders.count"], ...longer })?.target).toBe(
      "limit:*",
    );
    // Within the usual limits, a read needs no permission.
    expect(grantTargetOf("function.run", { name: "workspace.forecast" })).toBeUndefined();
  });

  it("holds for what it names alone", () => {
    const grant = { command: "function.run", target: "limit:workspace.forecast" };
    expect(isGrantable(grant)).toBe(true);
    expect(grantMatches(grant, "function.run", NAMED)).toBe(true);
    expect(grantMatches(grant, "function.run", { ...NAMED, name: "workspace.other" })).toBe(false);
    expect(grantMatches(grant, "code.run", { code: "pass", ...longer })).toBe(false);
  });
});

describe("grantTargetOf", () => {
  it.each([
    [
      "web.read",
      { url: "https://Docs.example.test/" },
      "https://docs.example.test/",
      "Read pages on docs.example.test",
    ],
    [
      "web.read",
      { url: "https://docs.example.test/a/#b" },
      "https://docs.example.test/a",
      "Read docs.example.test/a",
    ],
    ["draft.publish", { kind: "cube", name: "aov" }, "cube:aov", "Publish cube aov"],
    [
      "cube.join.add",
      { cube: "orders", to: "items" },
      "cube:orders->items",
      "Add join from orders to items",
    ],
    ["cube.change", { cube: "orders" }, "cube:orders", "Change cube orders"],
    ["app.set", { app: "weekly", title: "Weekly" }, "app:weekly", "Update settings for app weekly"],
    ["home.mirror.refresh", {}, "*", "Refresh Home numbers"],
    ["pin.add", { app: "weekly", hub: "ops" }, "app:weekly", "Pin app weekly"],
    ["pin.add", { hub: "ops" }, "hub:ops", "Pin hub ops"],
    [
      "load.schedule",
      { load: "meta", schedule: "daily" },
      "load:meta:daily",
      "Switch schedule daily for load meta",
    ],
    [
      "load.schedule.apply",
      { changes: [{ load: "meta", schedule: "daily", cadence: "hourly" }], version: "v1" },
      "load:meta:daily",
      "Change how often or when load meta runs (daily)",
    ],
    ["source.add", { source: "meta" }, "source:meta", "Turn on source meta"],
    [
      "source.add",
      { source: "meta", connection: "eu" },
      "source:meta:eu",
      "Turn on source meta (eu)",
    ],
    [
      "source.set",
      { source: "meta", settings: { schedule: { refresh: "daily" } } },
      "source:meta",
      "Add schedule for meta",
    ],
    [
      "source.table.add",
      { source: "meta", table: "ads" },
      "source:meta:ads",
      "Add table ads to meta",
    ],
    [
      "source.table.add",
      { source: "meta", table: "ads", connection: "eu" },
      "source:meta:eu:ads",
      "Add table ads to meta (eu)",
    ],
  ])("scopes %s %j to one target", (command, input, target, label) => {
    expect(grantTargetOf(command, input)).toEqual({ target, label });
    expect(grantMatches({ command, target }, command, input)).toBe(true);
    expect(grantMatches({ command, target: `${target}-other` }, command, input)).toBe(false);
  });

  it.each([
    ["web.read", { url: "https://docs.example.test/?q=secret" }],
    ["draft.publish", { kind: "cube" }],
    ["draft.publish", { kind: "", name: "aov" }],
    ["draft.publish", { kind: "metric", name: "aov" }],
    ["draft.publish", { kind: "segment", name: "big" }],
    ["draft.publish", { kind: "dimension", name: "email" }],
    ["draft.publish", { kind: "cube.view", name: "sales" }],
    ["draft.publish", { kind: "cube.access", name: "orders" }],
    ["draft.publish", { kind: "cube.edit", name: "orders" }],
    ["draft.publish", { kind: "cube.review", name: "orders" }],
    ["draft.publish", { kind: "cube.view.edit", name: "sales" }],
    ["cube.join.add", { cube: "orders", to: "" }],
    ["cube.change", { cube: 3 }],
    ["app.set", { app: "weekly", archived: true }],
    ["app.set", { app: "weekly", visibility: "everyone" }],
    ["home.mirror.refresh", null],
    ["home.mirror.refresh", []],
    ["pin.add", {}],
    ["load.schedule", { load: "meta" }],
    ["load.schedule.apply", { undo: "latest", version: "v1" }],
    [
      "load.schedule.apply",
      { changes: [{ load: "meta", schedule: "daily", skipNext: true }], version: "v1" },
    ],
    [
      "load.schedule.apply",
      {
        changes: [
          { load: "meta", schedule: "daily", at: "07:00" },
          { load: "ads", schedule: "daily", at: "07:00" },
        ],
        version: "v1",
      },
    ],
    ["source.add", { source: "meta", connection: "" }],
    ["source.set", { source: "meta", settings: { account: "2" } }],
    ["source.table.add", { source: "meta", table: "ads", connection: "" }],
    ["source.table.add", { source: "meta" }],
    ["access.edit", { ops: [] }],
    ["routine.run", { id: "low-sales" }],
    ["schedule.run", { pass: "checks" }],
    ["stack.migrate", {}],
    ["new.thing", {}],
  ])("never grants %s %j", (command, input) => {
    expect(grantTargetOf(command, input)).toBeUndefined();
    expect(grantMatches({ command, target: "*" }, command, input)).toBe(false);
  });
});

it("lets a web grant cover the pages under its path, not a path that only starts alike", () => {
  const covers = (target: string, url: string) =>
    grantMatches({ command: "web.read", target }, "web.read", { url });
  expect(covers("https://a.test/", "https://a.test/notes")).toBe(true);
  expect(covers("https://a.test/notes", "https://a.test/notes/1")).toBe(true);
  expect(covers("https://a.test/notes", "https://a.test/notes-private")).toBe(false);
  expect(covers("not a url/", "https://a.test/notes")).toBe(false);
});

it("drops a permission saved for a kind of draft that now asks each time", () => {
  const saved = (target: string) => ({
    ...{ id: "g1", command: "draft.publish", target, label: "Publish it" },
    grantedAt: "2026-11-18T14:00:00.000Z",
  });
  expect(isGrantable(saved("metric:orders.aov"))).toBe(false);
  expect(isGrantable(saved("cube.view:sales"))).toBe(false);
  expect(isGrantable(saved("dbt:fct_orders"))).toBe(true);
  expect(isGrantable({ command: "load.start", target: "load:orders" })).toBe(true);
  expect(addRoutineGrant([], saved("metric:orders.aov"))).toEqual([]);
});
