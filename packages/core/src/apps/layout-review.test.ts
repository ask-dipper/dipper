import { expect, it } from "bun:test";
import type { App, Component } from "@dipper/contracts";
import { reviewLayout } from "./layout-review.ts";

type At = NonNullable<Component["at"]>;

const kpi = (id: string, x: number): Component => ({
  id,
  type: "kpi",
  dataset: "totals",
  field: `sales.${id}`,
  at: { x, y: 0, w: 3, h: 8 },
});
const chart = (id: string, at: At, type: "line" | "bar" = "line"): Component => ({
  id,
  type,
  dataset: "daily",
  x: "sales.day",
  y: [`sales.${id}`],
  at,
});
const heading = (id: string, y: number): Component => ({
  id,
  type: "section",
  title: id,
  at: { x: 0, y, w: 12, h: 3 },
});
const table = (id: string, y: number): Component => ({
  id,
  type: "table",
  dataset: "products",
  at: { x: 0, y, w: 12, h: 22 },
});

const KPIS = [kpi("revenue", 0), kpi("profit", 3), kpi("spend", 6), kpi("customers", 9)];
const app = (layout: Component[]): App => ({ id: "founder-brief", title: "Founder brief", layout });

/** A founder's page: four KPIs, daily revenue and gross profit, platform spend, customer mix and
 * product changes. */
it("has nothing to say about a page with one wide trend and its secondary charts paired", () => {
  const notes = reviewLayout(
    app([
      ...KPIS,
      chart("revenue_and_profit", { x: 0, y: 8, w: 12, h: 22 }),
      chart("platform_spend", { x: 0, y: 30, w: 6, h: 18 }, "bar"),
      chart("customer_mix", { x: 6, y: 30, w: 6, h: 18 }, "bar"),
      heading("Product changes", 48),
      table("product_changes", 51),
    ]),
  );
  expect([...notes]).toEqual([]);
});

it("flags the charts after the first when three or more stack at full width", () => {
  const notes = reviewLayout(
    app([
      ...KPIS,
      chart("revenue_and_profit", { x: 0, y: 8, w: 12, h: 22 }),
      chart("platform_spend", { x: 0, y: 30, w: 12, h: 22 }, "bar"),
      chart("customer_mix", { x: 0, y: 52, w: 12, h: 22 }, "bar"),
      table("product_changes", 74),
    ]),
  );
  expect([...notes.keys()]).toEqual(["platform_spend", "customer_mix"]);
  expect(notes.get("platform_spend")?.[0]).toContain("3 full-width charts");
  expect(notes.get("platform_spend")?.[0]).toContain("6 columns");
});

it("leaves two full-width charts alone, and a run a heading breaks", () => {
  const notes = reviewLayout(
    app([
      chart("revenue", { x: 0, y: 0, w: 12, h: 22 }),
      chart("profit", { x: 0, y: 22, w: 12, h: 22 }),
      heading("Spend", 44),
      chart("spend", { x: 0, y: 47, w: 12, h: 22 }),
      chart("mix", { x: 0, y: 69, w: 12, h: 22 }),
    ]),
  );
  expect([...notes]).toEqual([]);
});

it("flags charts side by side at different heights", () => {
  const notes = reviewLayout(
    app([
      chart("platform_spend", { x: 0, y: 0, w: 6, h: 22 }, "bar"),
      chart("customer_mix", { x: 6, y: 0, w: 6, h: 16 }, "bar"),
    ]),
  );
  expect([...notes.keys()]).toEqual(["platform_spend", "customer_mix"]);
  expect(notes.get("customer_mix")?.[0]).toContain("platform_spend");
  expect(notes.get("platform_spend")?.[0]).toContain("customer_mix");
});

it("lets a KPI sit beside a taller trend", () => {
  const notes = reviewLayout(app([kpi("revenue", 0), chart("trend", { x: 3, y: 0, w: 9, h: 22 })]));
  expect([...notes]).toEqual([]);
});

it("flags a heading with no card under it", () => {
  const notes = reviewLayout(
    app([
      ...KPIS,
      heading("Headline KPIs", 8),
      heading("Trends", 11),
      chart("revenue", { x: 0, y: 14, w: 12, h: 22 }),
      heading("Notes", 36),
    ]),
  );
  expect([...notes.keys()]).toEqual(["Headline KPIs", "Notes"]);
  expect(notes.get("Notes")?.[0]).toContain("above the cards it names");
});

it("says nothing of a page one component fills, or a document", () => {
  const fill = chart("revenue", { x: 0, y: 0, w: 12, h: 22 });
  expect([...reviewLayout({ id: "a", title: "A", layout: { fill } })]).toEqual([]);
});

it("counts a map among the charts", () => {
  const map: Component = {
    id: "by_state",
    type: "map",
    dataset: "states",
    geography: "sales.state",
    value: "sales.revenue",
    at: { x: 0, y: 22, w: 12, h: 22 },
  };
  const notes = reviewLayout(
    app([
      chart("revenue", { x: 0, y: 0, w: 12, h: 22 }),
      map,
      chart("mix", { x: 0, y: 44, w: 12, h: 22 }, "bar"),
    ]),
  );
  expect([...notes.keys()]).toEqual(["by_state", "mix"]);
});
