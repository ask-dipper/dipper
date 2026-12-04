// @vitest-environment happy-dom
import type { CubePreviewResult } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { CubePreviewCard } from "./cube-preview.tsx";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

const number = (name: string, title: string, format?: string) => ({
  name,
  title,
  shortTitle: title,
  type: "number" as const,
  ...(format === undefined ? {} : { format }),
});

const metricColumns = [
  number("refunds.refund_count", "Refund count"),
  number("refunds.refunded_amount", "Refunded amount", "currency"),
];

const preview: CubePreviewResult = {
  name: "refunds",
  title: "Refunds",
  description: "One row per refund.",
  mart: "fct_refunds",
  file: "model/cubes/refunds.yml",
  table: "lake.marts.fct_refunds",
  definition: "cubes:\n  - name: refunds\n",
  members: [
    {
      name: "refunds.refunded_at",
      title: "Refunded at",
      kind: "dimension",
      visibleTo: ["finance", "marketing"],
    },
    { name: "refunds.reason", title: "Reason", kind: "dimension", visibleTo: ["finance"] },
    {
      name: "refunds.refund_count",
      title: "Refund count",
      kind: "metric",
      visibleTo: ["finance", "marketing"],
    },
    {
      name: "refunds.refunded_amount",
      title: "Refunded amount",
      kind: "metric",
      visibleTo: ["finance"],
    },
  ],
  key: { column: "refund_id", tested: true },
  warnings: ["refunded_amount is hidden from marketing, since another cube hides amount from it."],
  days: { from: "2026-10-19", to: "2026-11-17" },
  months: { from: "2025-11-01", to: "2026-10-31" },
  total: {
    columns: metricColumns,
    rows: [{ "refunds.refund_count": 12, "refunds.refunded_amount": 340.5 }],
    truncated: false,
  },
  byMonth: null,
  version: 3,
};

it("shows what the cube holds, who it is for, and each metric's number", () => {
  render(<CubePreviewCard preview={preview} />);
  const card = within(screen.getByRole("region", { name: "Draft cube: Refunds" }));
  expect(card.getByText("Only for finance, marketing")).toBeTruthy();
  expect(card.getByText("One row per refund.")).toBeTruthy();
  expect(card.getByRole("columnheader", { name: "Last 30 days" })).toBeTruthy();
  const count = within(card.getByRole("row", { name: /Refund count/ }));
  expect(count.getByText("12")).toBeTruthy();
  const amount = within(card.getByRole("row", { name: /Refunded amount/ }));
  expect(amount.getByText("$341")).toBeTruthy();
  // A metric fewer groups see says so on its own row.
  expect(amount.getByText("Only finance")).toBeTruthy();
  // The fields to split by go by the names people see, with fewer groups said the same way.
  const splits = within(card.getByRole("list"));
  expect(splits.getByText("Refunded at")).toBeTruthy();
  expect(splits.getByText("Reason")).toBeTruthy();
  expect(splits.getByText("· Only finance")).toBeTruthy();
  // Where the cube reads comes after its numbers.
  expect(card.getByText("fct_refunds")).toBeTruthy();
  expect(card.getByText("lake.marts.fct_refunds")).toBeTruthy();
  expect(card.getByText("refund_id, tested by dbt as unique")).toBeTruthy();
  expect(card.getByText(/hidden from marketing/)).toBeTruthy();
});

it("draws each metric's last 12 months, and lists them for whoever opens them", () => {
  const byMonth = {
    columns: [
      { name: "refunds.refunded_at.month", title: "Refunded at", type: "time" as const },
      ...metricColumns.map((column) => ({ ...column, shortTitle: column.name })),
    ],
    rows: [
      {
        "refunds.refunded_at.month": "2025-11-01T00:00:00.000",
        "refunds.refund_count": 9,
        "refunds.refunded_amount": 120,
      },
      {
        "refunds.refunded_at.month": "2025-12-01T00:00:00.000",
        "refunds.refund_count": 14,
        "refunds.refunded_amount": 410,
      },
    ],
    truncated: false,
  };
  render(<CubePreviewCard preview={{ ...preview, byMonth }} />);
  expect(screen.getByRole("columnheader", { name: "Last 12 months" })).toBeTruthy();
  expect(screen.queryByText("Dec 2025")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Each month" }));
  const header = screen.getByRole("columnheader", { name: "Refund count" });
  expect(header.closest(".overflow-x-auto")).toBeTruthy();
  const december = within(screen.getByRole("row", { name: /Dec 2025/ }));
  expect(december.getByText("14")).toBeTruthy();
  expect(december.getByText("$410")).toBeTruthy();
});

it("keeps the file closed until someone opens it", () => {
  render(<CubePreviewCard preview={preview} />);
  expect(screen.queryByText(/name: refunds/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "The file, model/cubes/refunds.yml" }));
  expect(screen.getByText(/name: refunds/)).toBeTruthy();
});

it("says why someone outside the cube's groups gets no numbers", () => {
  const hidden = "You can't see this cube's numbers. It would be for finance.";
  const { days: _days, ...undated } = preview;
  render(<CubePreviewCard preview={{ ...undated, hidden, total: null }} />);
  expect(screen.getByText(hidden)).toBeTruthy();
  expect(screen.queryByText("12")).toBeNull();
  // The metrics are still listed by name, without numbers.
  expect(screen.getByRole("row", { name: /Refund count/ })).toBeTruthy();
});

it("shows the count of a key dbt doesn't test, and says when it repeats", () => {
  const key = { column: "event_id", tested: false };
  const { rerender } = render(
    <CubePreviewCard preview={{ ...preview, key, keyCount: { rows: 10, keys: 10 } }} />,
  );
  expect(screen.getByText("event_id, different on each of 10 rows")).toBeTruthy();
  rerender(<CubePreviewCard preview={{ ...preview, key, keyCount: { rows: 10, keys: 9 } }} />);
  expect(
    screen.getByText(
      "Key event_id repeats: 10 rows hold 9 values, so the cube can't be published with it.",
    ),
  ).toBeTruthy();
  expect(screen.getAllByText(/repeats/)).toHaveLength(1);
});

it("becomes a row of the chat when draft.preview of a cube ends", () => {
  const running = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", tool: "draft.preview", callId: "call-1" },
  });
  const done = chatReducer(running, {
    type: "event",
    event: {
      type: "tool_end",
      tool: "draft.preview",
      callId: "call-1",
      ok: true,
      cubePreview: preview,
    },
  });
  expect(rowsOf(done)).toContainEqual({ kind: "cube", callId: "call-1", preview });
});
