import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { AnswerCard } from "./answer-card.tsx";
import { AnswerToolsProvider, PLAIN_LOOK } from "./answer-tools.ts";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";
import { eventOf, type ShownAnswer } from "@dipper/agent/browser";

const REVENUE = "sales.net_revenue";
const CHANNEL = "sales.sales_channel";

const answer: ShownAnswer = {
  line: "Net revenue by channel, October 2026.",
  app: {
    id: "answer",
    title: "Net revenue by channel, October 2026.",
    datasets: { answer: { limit: 500, measures: [REVENUE], dimensions: [CHANNEL] } },
    layout: { fill: { type: "bar", id: "answer", dataset: "answer", x: CHANNEL, y: [REVENUE] } },
  },
  result: {
    columns: [
      { name: CHANNEL, title: "Sales channel", type: "string" },
      { name: REVENUE, title: "Net revenue", type: "number", aggType: "sum" },
    ],
    current: {
      dates: null,
      rows: [
        { [CHANNEL]: "Online store", [REVENUE]: 41_200 },
        { [CHANNEL]: "Retail, east", [REVENUE]: 9800 },
      ],
      truncated: false,
    },
    comparison: null,
    note: null,
  },
  asOf: "2026-11-08T04:30:00.000Z",
};

// happy-dom lays nothing out, so give the table's scroller a size for its rows to fill.
beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
});

/** Opens the answer's "..." menu and picks one of its items. */
async function pick(name: string): Promise<void> {
  fireEvent.keyDown(screen.getByRole("button", { name: "More for this answer" }), {
    key: "Enter",
  });
  await screen.findByRole("menu");
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await waitFor(() => {
    expect(screen.queryByRole("menu")).toBeNull();
  });
}

it("shows the as-of time, the line in its menu, and the rows as a table on request", async () => {
  render(<AnswerCard answer={answer} callId="a1" />);
  const card = screen.getByRole("region", { name: answer.line });
  // The line names the card and heads its menu, and only the time shows under the chart.
  expect(card.textContent).toContain("As of Nov 7, 11:30 PM");
  expect(card.textContent).not.toContain(answer.line);
  expect(screen.queryByRole("table")).toBeNull();
  // The card has one button, the menu's: the panel's own button makes the chat a full page.
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.keyDown(screen.getByRole("button", { name: "More for this answer" }), {
    key: "Enter",
  });
  expect((await screen.findByRole("menu")).textContent).toContain(answer.line);
  fireEvent.click(screen.getByRole("menuitem", { name: "View as table" }));
  await waitFor(() => {
    expect(screen.queryByRole("menu")).toBeNull();
  });
  expect((await screen.findByRole("table")).textContent).toContain("Online store");
  await pick("View as chart");
  expect(screen.queryByRole("table")).toBeNull();
});

it("shows both groups of an Analysis chart and keeps them in its table without offering Add to app", async () => {
  const computed: ShownAnswer = {
    ...answer,
    analysis: { grouping: ["week"] },
    app: {
      id: "answer",
      title: "Weekly return rate",
      layout: {
        fill: {
          type: "line",
          id: "answer",
          dataset: "answer",
          x: "week",
          y: ["paid", "all"],
          strokes: { all: "dashed" },
          colors: { paid: 1, all: 2 },
        },
      },
    },
    result: {
      ...answer.result,
      columns: [
        { name: "week", title: "Week", type: "time" },
        { name: "paid", title: "Paid search", type: "number" },
        { name: "all", title: "All channels", type: "number" },
      ],
      current: {
        dates: null,
        truncated: false,
        rows: [
          { week: "2026-10-05", paid: 14.25, all: 12.5 },
          { week: "2026-10-12", paid: 11, all: 15 },
        ],
      },
    },
  };
  const addToApp = {
    apps: vi.fn().mockResolvedValue([]),
    add: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK }, addToApp }}>
      <AnswerCard answer={computed} callId="computed" />
    </AnswerToolsProvider>,
  );
  expect(screen.getByText("Analysis")).toBeDefined();
  expect(screen.getAllByText("Paid search").length).toBeGreaterThan(0);
  expect(screen.getByText("All channels").querySelector('[data-mark="dashed"]')).not.toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: "More for this answer" }), { key: "Enter" });
  await screen.findByRole("menu");
  expect(screen.queryByRole("menuitem", { name: /add to app/i })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "View as table" }));
  const tableView = await screen.findByRole("table");
  expect(tableView.textContent).toContain("14.25");
  expect(tableView.textContent).toContain("12.5");
});

it("links a verified answer to the published app it is from", () => {
  const verified = { ...answer, source: { app: "weekly-sales", title: "Weekly sales" } };
  render(<AnswerCard answer={verified} callId="a1" />);
  const link = screen.getByRole("link", { name: "Weekly sales" });
  expect(link.getAttribute("href")).toBe("/apps/weekly-sales");
  expect(screen.getByRole("region", { name: answer.line }).textContent).toContain(
    " · From Weekly sales",
  );
  cleanup();
  render(<AnswerCard answer={answer} callId="a1" />);
  expect(screen.queryByRole("link")).toBeNull();
});

it("leaves out View as table for a table, and Download PNG with nothing to draw it", async () => {
  const table: ShownAnswer = {
    ...answer,
    app: { ...answer.app, layout: { fill: { type: "table", id: "answer", dataset: "answer" } } },
  };
  render(<AnswerCard answer={table} callId="a1" />);
  expect((await screen.findByRole("table")).textContent).toContain("Retail, east");
  fireEvent.keyDown(screen.getByRole("button", { name: "More for this answer" }), {
    key: "Enter",
  });
  await screen.findByRole("menu");
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Download CSV"]);
});

it("asks the server for the PNG of its own call, and says why one failed", async () => {
  const png = vi.fn(async () => Promise.reject(new Error("no")));
  render(
    <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK }, png }}>
      <AnswerCard answer={answer} callId="a1" />
    </AnswerToolsProvider>,
  );
  await pick("Download PNG");
  expect(png).toHaveBeenCalledWith("a1");
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toBe("Something went wrong.");
  });
});

it("keeps the answer through live events and restored conversation history", () => {
  const end = eventOf({ type: "tool_end", tool: "answer.show", callId: "a1", ok: true, answer });
  expect(end).toBeDefined();
  const started = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", tool: "answer.show", callId: "a1" },
  });
  const ended = end === undefined ? started : chatReducer(started, { type: "event", event: end });
  expect(rowsOf(ended)).toContainEqual({ kind: "shown", callId: "a1", answer });
  const restored = rowsOf({
    ...EMPTY_VIEW,
    history: [{ type: "tool_result", callId: "a1", ok: true, answer }],
  });
  expect(restored).toContainEqual({ kind: "shown", callId: "a1", answer });
});
