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

const KPIS = [kpi("revenue", 0), kpi("profit", 3), kpi("spend", 6), kpi("customers", 9)];
const app = (layout: Component[]): App => ({ id: "founder-brief", title: "Founder brief", layout });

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

it("says nothing of a page one component fills", () => {
  const fill = chart("revenue", { x: 0, y: 0, w: 12, h: 22 });
  expect([...reviewLayout({ id: "a", title: "A", layout: { fill } })]).toEqual([]);
});
