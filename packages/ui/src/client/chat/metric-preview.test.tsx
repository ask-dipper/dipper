// @vitest-environment happy-dom
import type { MetricPreviewResult } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { MetricPreviewCard } from "./metric-preview.tsx";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

const number = (name: string, title: string) => ({
  name,
  title,
  shortTitle: title,
  type: "number" as const,
});
const BIG = number("orders.big_orders", "Big orders");
const COUNT = number("orders.count", "Orders");
const MONTH = { name: "orders.ordered_at.month", title: "Month", type: "time" as const };

const preview: MetricPreviewResult = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  filter: "order_value > 200",
  visibleTo: ["everyone"],
  warnings: [
    '"big orders" also names orders.large, so the agent will ask which one a question means.',
  ],
  comparedWith: ["orders.count"],
  days: { from: "2026-10-20", to: "2026-11-18" },
  months: { from: "2025-11-01", to: "2026-10-31" },
  total: {
    columns: [BIG, COUNT],
    rows: [{ "orders.big_orders": 50, "orders.count": 1253 }],
    truncated: false,
  },
  byMonth: {
    columns: [MONTH, BIG, COUNT],
    rows: [
      {
        "orders.ordered_at.month": "2025-11-01T00:00:00.000",
        "orders.big_orders": 47,
        "orders.count": 1375,
      },
      {
        "orders.ordered_at.month": "2025-12-01T00:00:00.000",
        "orders.big_orders": 61,
        "orders.count": 1402,
      },
    ],
    truncated: false,
  },
  version: 1,
};

it("shows what the draft would add, who would see it, and its number beside the nearest metric", () => {
  render(<MetricPreviewCard preview={preview} />);
  const card = screen.getByRole("region", { name: "Draft metric: Big orders" });
  expect(within(card).getByText("Draft metric")).toBeTruthy();
  // A metric for everyone says nothing about who it is for.
  expect(within(card).queryByText(/for everyone/i)).toBeNull();
  expect(within(card).getByText("Orders worth over $200.")).toBeTruthy();
  expect(within(card).getByText("50")).toBeTruthy();
  // The period in a few words, with its exact days for whoever hovers.
  expect(within(card).getByText("Last 30 days").title).toBe(
    "Oct 20 – Nov 18, 2026, completed days only",
  );
  expect(within(card).getByText("1,253")).toBeTruthy();
  // How it is calculated stays in view: it is what publishing would add.
  expect(within(card).getByText("orders.big_orders")).toBeTruthy();
  expect(within(card).getByText("order_value > 200")).toBeTruthy();
  expect(within(card).getByText(/also names orders\.large/)).toBeTruthy();
});

it("draws the year as a line, and keeps each month's number for whoever opens it", () => {
  render(<MetricPreviewCard preview={preview} />);
  expect(screen.getByText("Nov 2025")).toBeTruthy();
  expect(screen.getByText("Dec 2025")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  const each = screen.getByRole("button", { name: "Each month" });
  expect(each.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(each);
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows.map((row) => row.textContent)).toEqual([
    "MonthBig ordersOrders",
    "Nov 2025471,375",
    "Dec 2025611,402",
  ]);
});

it("shows a changed metric's number as it is now, and each month before and after", () => {
  const was = (rows: Record<string, string | number>[]) => ({
    columns: [...(rows.length > 1 ? [MONTH] : []), BIG],
    rows,
    truncated: false,
  });
  const before = {
    total: was([{ "orders.big_orders": 38 }]),
    byMonth: was([
      { "orders.ordered_at.month": "2025-12-01T00:00:00.000", "orders.big_orders": 52 },
      { "orders.ordered_at.month": "2025-11-01T00:00:00.000", "orders.big_orders": 40 },
    ]),
  };
  render(<MetricPreviewCard preview={{ ...preview, before }} />);
  expect(screen.getByText("50")).toBeTruthy();
  expect(screen.getByText(/Now/).textContent).toBe(" · Now 38");
  fireEvent.click(screen.getByRole("button", { name: "Each month" }));
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows.map((row) => row.textContent)).toEqual([
    "MonthBig ordersNowOrders",
    "Nov 202547401,375",
    "Dec 202561521,402",
  ]);
  expect(screen.getByRole("cell", { name: "61" }).classList.contains("font-medium")).toBe(true);
  expect(screen.getByRole("cell", { name: "52" }).classList.contains("font-medium")).toBe(false);
});

it("says why there are no numbers for someone whose groups wouldn't see the metric", () => {
  const hidden =
    "You can't see this metric's numbers. It would be for finance, and you aren't in that group.";
  render(
    <MetricPreviewCard
      preview={{ ...preview, visibleTo: ["finance"], hidden, total: null, byMonth: null }}
    />,
  );
  expect(screen.getByText(hidden)).toBeTruthy();
  expect(screen.getByText("Only for finance")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Each month" })).toBeNull();
});

it("gives a cube with no date one number over all time", () => {
  const { days: _days, months: _months, ...undated } = preview;
  render(<MetricPreviewCard preview={{ ...undated, byMonth: null }} />);
  expect(screen.getByText("All time")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Each month" })).toBeNull();
});

it("becomes a row of the chat when draft.preview of a metric ends", () => {
  const running = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", tool: "draft.preview", callId: "call-1" },
  });
  const done = chatReducer(running, {
    type: "event",
    event: { type: "tool_end", tool: "draft.preview", callId: "call-1", ok: true, preview },
  });
  expect(rowsOf(done)).toContainEqual({ kind: "preview", callId: "call-1", preview });
});
