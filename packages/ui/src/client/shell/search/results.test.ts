import type { Metric } from "@dipper/core/browser";
import { expect, test } from "bun:test";
import { appSummary, hubSummary } from "../../../../test/client/fake-api.ts";
import { rowKey, searchResults, type Action, type Pins, type SearchData } from "./results.ts";

const metric = (name: string, title: string, aliases: string[] = []): Metric => ({
  name,
  title,
  aliases,
  icon: "chart-line",
  targets: [],
  apps: [],
  splitBy: [],
});

const DATA: SearchData = {
  apps: [
    appSummary("daily-pulse", "Daily pulse", {
      description: "Yesterday at a glance",
      components: ["Net revenue by week", "Orders"],
    }),
    appSummary("returns", "Returns"),
    appSummary("margin", "Contribution margin"),
  ],
  metrics: [
    metric("sales.net_revenue", "Net revenue", ["sales", "income"]),
    metric("sales.return_rate", "Return rate"),
    metric("sales.refunds", "Refunds"),
  ],
  skills: [],
};
const NO_PINS: Pins = { pinned: [], recent: [] };
const icon = (): null => null;
const run = (): void => undefined;
const ACTIONS: readonly Action[] = [
  { id: "settings", title: "Open settings", icon, run, aliases: ["preferences"] },
  { id: "shortcuts", title: "Keyboard shortcuts", icon, run, keys: "?" },
];

function listed(query: string, pins: Pins = NO_PINS): [string, string[]][] {
  return searchResults({ data: DATA, pins, actions: ACTIONS, query }).map((group) => [
    group.heading,
    group.rows.map(rowKey),
  ]);
}

test("with nothing typed, lists pinned apps, recent apps, the other apps, then actions", () => {
  expect(listed("", { pinned: ["margin", "gone"], recent: ["returns", "margin"] })).toEqual([
    ["Pinned", ["app:margin"]],
    ["Recently opened", ["app:returns"]],
    ["Apps", ["app:daily-pulse"]],
    ["Actions", ["action:settings", "action:shortcuts"]],
  ]);
});

test("with nothing typed and no pins, lists the apps and the actions, and no metrics", () => {
  expect(listed(" ").map(([heading]) => heading)).toEqual(["Apps", "Actions"]);
});

test("a query lists the apps and metrics that match, best group first", () => {
  expect(listed("return")).toEqual([
    ["Apps", ["app:returns"]],
    ["Metrics", ["metric:sales.return_rate"]],
  ]);
  expect(listed("net rev")[0]).toEqual(["Metrics", ["metric:sales.net_revenue"]]);
});

test("a query finds a metric by an alias, and with one typo", () => {
  expect(listed("income")).toEqual([["Metrics", ["metric:sales.net_revenue"]]]);
  expect(listed("refunts")).toEqual([["Metrics", ["metric:sales.refunds"]]]);
});

test("a query finds an action by its title or another word for it", () => {
  expect(listed("preferences")).toEqual([["Actions", ["action:settings"]]]);
  expect(listed("keyboard")).toEqual([["Actions", ["action:shortcuts"]]]);
});

test("pinned apps, then recent ones, win a tie", () => {
  const data = { ...DATA, apps: [1, 2, 3].map((n) => appSummary(`a${String(n)}`, "Sales")) };
  const pins = { pinned: ["a3"], recent: ["a2"] };
  const [apps] = searchResults({ data, pins, actions: [], query: "sales" });
  expect(apps?.rows.map(rowKey)).toEqual(["app:a3", "app:a2", "app:a1"]);
});

test("lists the hubs after the apps, and a query finds a hub by its title", () => {
  const data = { ...DATA, hubs: [hubSummary("growth", "Growth"), hubSummary("ops", "Operations")] };
  const keys = (query: string): [string, string[]][] =>
    searchResults({ data, pins: NO_PINS, actions: [], query }).map((group) => [
      group.heading,
      group.rows.map(rowKey),
    ]);
  expect(keys("")).toEqual([
    ["Apps", ["app:daily-pulse", "app:returns", "app:margin"]],
    ["Hubs", ["hub:growth", "hub:ops"]],
  ]);
  expect(keys("growth")).toEqual([["Hubs", ["hub:growth"]]]);
});
