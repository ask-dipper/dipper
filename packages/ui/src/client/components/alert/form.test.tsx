// @vitest-environment happy-dom
import type { AlertStart, AlertView, CheckResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import type { NewAlert } from "../../stack-api.ts";
import { ApiError } from "../../api.ts";
import { AlertForm, type FormApi } from "./form.tsx";
import { cronOf } from "./schedule.tsx";

const START: AlertStart = {
  query: {
    measures: ["orders.net_revenue", "orders.count"],
    dates: {
      dimension: "orders.ordered_at",
      range: { operator: "in_last", count: 7, unit: "day", completed: true },
    },
  },
  measures: [
    { name: "orders.net_revenue", title: "Net revenue" },
    { name: "orders.count", title: "Orders" },
  ],
};

const MADE: AlertView = {
  id: "a1",
  owner: "sam@acme.com",
  name: "Net revenue goes above 50000",
  note: null,
  query: START.query,
  sql: "",
  schedule: "0 9 * * *",
  channel: "email",
  options: {},
  app: "weekly-sales",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T14:00:00.000Z",
  updatedAt: "2026-11-18T14:00:00.000Z",
  lastRun: null,
  scheduleInWords: "Daily at 9:00 AM",
  nextRunAt: "2026-11-19T14:00:00.000Z",
};

const FOUND: CheckResult = {
  triggered: true,
  columns: [],
  row: { value: 60_112, threshold: 50_000, triggered: true },
};

function draw(api: Partial<FormApi> = {}) {
  const previewAlert = vi.fn(async () => Promise.resolve(FOUND));
  const createAlert = vi.fn<(alert: NewAlert) => Promise<AlertView>>(async () =>
    Promise.resolve(MADE),
  );
  render(
    <AlertForm api={{ previewAlert, createAlert, ...api }} start={START} app="weekly-sales" />,
  );
  return { previewAlert, createAlert };
}

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

test("makes an alert from a preset, a daily schedule, and a name that follows the condition", async () => {
  const { createAlert } = draw();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Make alert" }).disabled).toBe(true);
  type("Threshold", "50000");
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
    "Net revenue goes above 50000",
  );
  expect(await screen.findByText("Daily at 9:00 AM, in your workspace’s time zone.")).toBeDefined();
  type("Note", " Check the Meta campaigns ");
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  expect((await screen.findByRole("status")).textContent).toContain(
    "Alert made: Net revenue goes above 50000",
  );
  expect(createAlert).toHaveBeenCalledWith({
    name: "Net revenue goes above 50000",
    note: "Check the Meta campaigns",
    query: START.query,
    sql: [
      "SELECT orders_net_revenue AS value,",
      "  50000 AS threshold,",
      "  coalesce(orders_net_revenue > 50000, false) AS triggered",
      "FROM result",
    ].join("\n"),
    schedule: "0 9 * * *",
    app: "weekly-sales",
  });
  expect(screen.getByRole("link", { name: "Open the alert" }).getAttribute("href")).toBe(
    "/alerts/a1",
  );
});

test("uses the selected measure and comparison in the check", async () => {
  const { createAlert } = draw();
  pickChoice(screen.getByRole("combobox", { name: "Measure" }), "Orders");
  pickChoice(screen.getByRole("combobox", { name: "Comparison" }), "falls below");
  type("Threshold", "10");
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  await screen.findByRole("status");
  expect(createAlert.mock.calls[0]?.[0].name).toBe("Orders falls below 10");
  expect(createAlert.mock.calls[0]?.[0].sql).toContain("coalesce(orders_count < 10, false)");
});

test("uses the selected weekday and time for a weekly schedule", async () => {
  const { createAlert } = draw();
  type("Threshold", "10");
  pickChoice(screen.getByRole("combobox", { name: "How often" }), "Every week");
  pickChoice(screen.getByRole("combobox", { name: "Day of the week" }), "Friday");
  pickChoice(screen.getByRole("combobox", { name: "Time of day" }), "3:00 PM");
  expect(
    await screen.findByText("Fridays at 3:00 PM, in your workspace’s time zone."),
  ).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  await screen.findByRole("status");
  expect(createAlert.mock.calls[0]?.[0].schedule).toBe("0 15 * * 5");
});

test("previews the check on current data, and clears the preview when the condition changes", async () => {
  const { previewAlert } = draw();
  type("Threshold", "50000");
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(
    await screen.findByText("This would send now: value 60,112, threshold 50,000."),
  ).toBeDefined();
  expect(previewAlert).toHaveBeenCalledWith(
    START.query,
    expect.stringContaining("orders_net_revenue > 50000"),
  );
  type("Threshold", "70000");
  expect(screen.queryByText(/This would send now/)).toBeNull();
});

test("sends the SQL and the schedule typed under Advanced", async () => {
  const { createAlert } = draw();
  type("Check SQL", "SELECT true AS triggered");
  type("Cron expression", "30 6 1 * *");
  type("Name", "First of the month");
  expect(await screen.findByText(/On the 1st of each month at 6:30 AM/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  await screen.findByRole("status");
  expect(createAlert.mock.calls[0]?.[0]).toMatchObject({
    name: "First of the month",
    sql: "SELECT true AS triggered",
    schedule: "30 6 1 * *",
  });
});

test("says why an alert wasn't made", async () => {
  draw({ createAlert: async () => Promise.reject(new ApiError("You have 25 active alerts.")) });
  type("Threshold", "5");
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  expect((await screen.findByRole("alert")).textContent).toBe("You have 25 active alerts.");
});

test("writes the schedule's cron expression on the hour", () => {
  expect(cronOf({ every: "hour", hour: 9, weekday: 1 })).toBe("0 * * * *");
  expect(cronOf({ every: "day", hour: 0, weekday: 1 })).toBe("0 0 * * *");
  expect(cronOf({ every: "week", hour: 9, weekday: 0 })).toBe("0 9 * * 0");
});
