// @vitest-environment happy-dom
import type { SegmentPreviewResult } from "@dipper/core/browser";
import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { rowsOf } from "./rows.ts";
import { SegmentPreviewCard } from "./segment-preview.tsx";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

const COUNT = {
  name: "orders.count",
  title: "Orders",
  shortTitle: "Orders",
  type: "number" as const,
};
const table = (count: number) => ({
  columns: [COUNT],
  rows: [{ "orders.count": count }],
  truncated: false,
});

const preview: SegmentPreviewResult = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  sql: "order_value > 200",
  visibleTo: ["everyone"],
  warnings: [],
  days: { from: "2026-10-20", to: "2026-11-18" },
  metrics: ["orders.count"],
  matched: table(49),
  all: table(1253),
  share: 49 / 1253,
  version: 1,
};

it("leads with the part of the rows the segment keeps, then says it in the cube's own metric", () => {
  render(<SegmentPreviewCard preview={preview} />);
  const card = screen.getByRole("region", { name: "Draft segment: Big orders" });
  expect(within(card).getByText("Draft segment")).toBeTruthy();
  expect(within(card).getByText("Orders worth over $200.")).toBeTruthy();
  expect(within(card).getByText("3.9%")).toBeTruthy();
  expect(card.textContent).toContain("49 of 1,253 orders");
  expect(within(card).getByText("Last 30 days").title).toBe(
    "Oct 20 – Nov 18, 2026, completed days only",
  );
  // The condition stays in view: it is what publishing would add.
  expect(within(card).getByText("Keeps rows where")).toBeTruthy();
  expect(within(card).getByText("order_value > 200")).toBeTruthy();
});

it("shows the metrics alone where the cube has no count to take a part of", () => {
  render(<SegmentPreviewCard preview={{ ...preview, share: null }} />);
  expect(screen.queryByText("3.9%")).toBeNull();
  expect(document.body.textContent).toContain("49 of 1,253 orders");
});

it("says why there are no numbers for someone whose groups wouldn't see the segment", () => {
  const hidden =
    "You can't see this segment's numbers. It would be for finance, and you aren't in that group.";
  render(
    <SegmentPreviewCard
      preview={{
        ...preview,
        visibleTo: ["finance"],
        hidden,
        matched: null,
        all: null,
        share: null,
      }}
    />,
  );
  expect(screen.getByText(hidden)).toBeTruthy();
  expect(screen.getByText("Only for finance")).toBeTruthy();
});

it("becomes a row of the chat when draft.preview of a segment ends", () => {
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
