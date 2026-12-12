import { expect, test } from "bun:test";
import { appSummary, hubSummary } from "../../../test/client/fake-api.ts";
import { countsOf, itemsOf, keyOf, rowsOf, type Marks } from "./rows.ts";
import type { QuickFilter, Sort } from "./view.ts";

const PULSE = appSummary("daily-pulse", "Daily pulse", {
  description: "Revenue, orders, and returns for the last 8 weeks.",
});
const AD_SPEND = appSummary("ad-spend", "Ad spend", {
  description: "Spend, clicks, and return on ad spend by platform.",
  owner: "Maya@acme.com",
});
const RETURNS = appSummary("returns", "returns", { description: "Return rate by reason." });
const WHOLESALE = appSummary("wholesale", "Wholesale", {
  owner: "maya@acme.com",
  draft: { version: 3, changes: 2, updatedAt: "2026-11-06T14:00:00.000Z", published: true },
});
const APPS = itemsOf([WHOLESALE, PULSE, RETURNS, AD_SPEND], []);
const SALES = hubSummary("sales", "Sales", {
  description: "Wholesale and retail, week by week.",
  apps: ["wholesale", "daily-pulse", "hidden"],
});
const GROWTH = hubSummary("growth", "Growth", {
  apps: ["daily-pulse", "ad-spend"],
});
// A hub may share an app's id: only the pinned hub is pinned, and only the app was opened.
const TWIN = hubSummary("returns", "Returns hub");
const MIXED = itemsOf([WHOLESALE, PULSE, RETURNS, AD_SPEND], [SALES, GROWTH, TWIN]);

const MARKS: Marks = {
  email: "maya@acme.com",
  pinned: new Set(["wholesale", "daily-pulse"]),
  pinnedHubs: new Set(["sales"]),
  opened: [
    { id: "returns", openedAt: "2026-11-06T13:00:00.000Z" },
    { id: "wholesale", openedAt: "2026-11-06T14:00:00.000Z" },
    { id: "ad-spend", openedAt: "2026-11-02T09:00:00.000Z" },
  ],
};

const ids = (filter: QuickFilter, query = ""): string[] =>
  rowsOf(APPS, { filter, query }, MARKS).map((item) => keyOf(item).replace("app:", ""));

const mixed = (filter: QuickFilter, query = ""): string[] =>
  rowsOf(MIXED, { filter, query }, MARKS).map(keyOf);

test("sorts every app A to Z, whatever the case", () => {
  expect(ids("all")).toEqual(["ad-spend", "daily-pulse", "returns", "wholesale"]);
});

test("sorts recently opened apps by when the person last opened them, newest first", () => {
  expect(ids("recent")).toEqual(["wholesale", "returns", "ad-spend"]);
});

test("keeps the pinned apps, and the apps the person owns, in any case of email", () => {
  expect(ids("pinned")).toEqual(["daily-pulse", "wholesale"]);
  expect(ids("mine")).toEqual(["ad-spend", "wholesale"]);
  expect(rowsOf(APPS, { filter: "mine", query: "" }, { ...MARKS, email: null })).toEqual([]);
});

test("searches titles and descriptions, within the filter", () => {
  expect(ids("all", "pulse")).toEqual(["daily-pulse"]);
  expect(ids("all", "RETURN")).toEqual(["ad-spend", "daily-pulse", "returns"]);
  expect(ids("pinned", "return")).toEqual(["daily-pulse"]);
});

test("forgives a typo in a title, but not letters scattered across a description", () => {
  expect(ids("all", "wholsale")).toEqual(["wholesale"]);
  // r-a-t-e is scattered through Daily pulse's description, and a word in Returns'.
  expect(ids("all", "rate")).toEqual(["returns"]);
});

test("counts each filter, leaving out the ones whose marks haven't loaded", () => {
  expect(countsOf(APPS, MARKS)).toEqual({ all: 4, pinned: 2, recent: 3, mine: 2, drafts: 1 });
  expect(countsOf(APPS, { email: "sam@acme.com" })).toEqual({ all: 4, mine: 0, drafts: 1 });
});

test("lists hubs and apps together, A to Z", () => {
  expect(mixed("all")).toEqual([
    "app:ad-spend",
    "app:daily-pulse",
    "hub:growth",
    "app:returns",
    "hub:returns",
    "hub:sales",
    "app:wholesale",
  ]);
});

test("puts a hub before an app of the same name", () => {
  const items = itemsOf([appSummary("sales-app", "Sales")], [SALES]);
  expect(rowsOf(items, { filter: "all", query: "" }, MARKS).map(keyOf)).toEqual([
    "hub:sales",
    "app:sales-app",
  ]);
});

test("filters hubs as it does apps, but only apps are mine, drafts, or recently opened", () => {
  expect(mixed("pinned")).toEqual(["app:daily-pulse", "hub:sales", "app:wholesale"]);
  expect(mixed("mine")).toEqual(["app:ad-spend", "app:wholesale"]);
  expect(mixed("drafts")).toEqual(["app:wholesale"]);
  expect(mixed("recent")).toEqual(["app:wholesale", "app:returns", "app:ad-spend"]);
});

test("searches a hub's title and description", () => {
  expect(mixed("all", "growth")).toEqual(["hub:growth"]);
  expect(mixed("all", "retail")).toEqual(["hub:sales"]);
});

test("counts the hubs with the apps", () => {
  expect(countsOf(MIXED, MARKS)).toEqual({ all: 7, pinned: 3, recent: 3, mine: 2, drafts: 1 });
});

// Made and changed in different orders, with two made at one time and two changed at one time.
const DATED = itemsOf(
  [
    appSummary("b", "Beta", {
      createdAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    }),
    appSummary("a", "alpha", {
      createdAt: "2026-05-01T10:00:00.000Z",
      updatedAt: "2026-06-01T10:00:00.000Z",
    }),
    appSummary("d", "Delta", {
      createdAt: "2026-01-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    }),
  ],
  [
    hubSummary("c", "Gamma", {
      createdAt: "2026-05-01T10:00:00.000Z",
      updatedAt: "2026-08-01T10:00:00.000Z",
    }),
  ],
);

const dated = (sort: Sort, filter: QuickFilter = "all", query = ""): string =>
  rowsOf(
    DATED,
    { filter, query, sort },
    {
      email: null,
      opened: [
        { id: "d", openedAt: "2026-11-01T10:00:00.000Z" },
        { id: "a", openedAt: "2026-11-02T10:00:00.000Z" },
      ],
    },
  )
    .map((item) => keyOf(item).slice(-1))
    .join("");

test("sorts hubs and apps by name, either way", () => {
  expect(dated("title-asc")).toBe("abdc");
  expect(dated("title-desc")).toBe("cdba");
});

test("sorts by last update and by creation, either way, with ties A to Z", () => {
  expect(dated("updated-desc")).toBe("bdca");
  expect(dated("updated-asc")).toBe("acbd");
  expect(dated("created-desc")).toBe("acbd");
  expect(dated("created-asc")).toBe("dbac");
});

test("keeps equal names in one order whichever way the names run", () => {
  const items = itemsOf([appSummary("sales-app", "Sales"), appSummary("zebra", "Zebra")], [SALES]);
  const keys = (sort: Sort): string[] =>
    rowsOf(items, { filter: "all", query: "", sort }, MARKS).map(keyOf);
  expect(keys("title-asc")).toEqual(["hub:sales", "app:sales-app", "app:zebra"]);
  expect(keys("title-desc")).toEqual(["app:zebra", "hub:sales", "app:sales-app"]);
});

test("sorts what a search and a filter leave, Recently opened too", () => {
  expect(dated("updated-desc", "all", "a")).toBe("bdca");
  expect(dated("updated-desc", "all", "delta")).toBe("d");
  expect(dated("title-asc", "recent")).toBe("ad");
  expect(dated("created-asc", "recent")).toBe("da");
});
