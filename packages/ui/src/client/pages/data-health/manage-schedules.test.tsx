import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import type { Calendar, CalendarPreview, LoadList } from "@dipper/core/browser";
import { fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import { HEALTH_NOW, sampleLoads } from "../../../../stories/sample-health.ts";
import { DataHealthPage } from "./data-health.tsx";

function scheduled(name: string, value: Calendar = {}): LoadList["loads"][number] {
  return {
    name,
    title: name,
    origin: "library",
    settings: [],
    location: "ingestion",
    schedules: [
      {
        name: `${name}_refresh`,
        title: "Refresh",
        role: "refresh",
        on: true,
        when: "Hourly",
        cron: "7 * * * *",
        cadence: {
          setting: `sources.${name}.schedule.refresh`,
          current: "hourly",
          allowed: ["hourly", "daily"],
        },
        calendar: { cron: "7 * * * *", zone: "America/New_York", value },
      },
    ],
  };
}
function show(developer = true, value: Calendar = {}) {
  const manual = ["lake_move", "lake_rollback", "weekly_report"].map((name) => ({
    name,
    title: name,
    settings: [],
    location: "ingestion",
    schedules: [],
  }));
  const firstSchedule: LoadList["loads"][number]["firstSchedule"] = {
    source: "google_sheets",
    connection: "budget",
    perTable: true,
    cadences: ["daily", "weekly"],
  };
  const plans = { ...scheduled("Plans"), schedules: [], firstSchedule };
  const loads = [...manual, plans, scheduled("Orders", value), scheduled("Stock")];
  const addSchedule = vi.fn(async () =>
    Promise.resolve({
      source: "google_sheets",
      wrote: "refresh: weekly",
      load: {
        ...scheduled("Plans"),
        schedules: scheduled("Plans").schedules.map((s) => ({ ...s, on: false })),
      },
      next: "Off.",
    }),
  );
  const preview: CalendarPreview = {
    version: "reviewed",
    changes: [
      {
        load: "Orders",
        schedule: "Orders_refresh",
        title: "Orders · Refresh",
        zone: "America/New_York",
        on: true,
        before: "Hourly",
        after: "Weekdays at 08:17",
        next: ["Mon 08:17"],
        warnings: ["This will increase API use."],
      },
    ],
  };
  const previewSchedules = vi.fn(async () => Promise.resolve(preview));
  const applySchedules = vi.fn(async () => Promise.resolve({ changed: ["Orders_refresh"] }));
  const api = fakeApi({
    ...sampleLoads(),
    listLoads: async () => Promise.resolve({ loads }),
    calendar: async () => Promise.resolve(CALENDAR),
    addSchedule,
    previewSchedules,
    applySchedules,
  });
  render(<DataHealthPage api={api} runsLoads={developer} now={HEALTH_NOW} />);
  return { previewSchedules, applySchedules, addSchedule };
}

test("only Build models and source loads show: maintenance and other manual jobs never do", async () => {
  show(false);
  const card = within(screen.getByRole("region", { name: "Loads" }));
  await card.findByRole("table");
  expect(card.queryByText("weekly_report")).toBeNull();
  expect(card.queryByText("lake_move")).toBeNull();
  expect(card.queryByText("lake_rollback")).toBeNull();
  expect(card.queryByRole("button", { name: "Manage schedules" })).toBeNull();
  expect(card.queryByRole("button", { name: /Add schedule/u })).toBeNull();
});

test("the first schedule is limited to the source's choices and starts off", async () => {
  const { addSchedule } = show();
  fireEvent.click(await screen.findByRole("button", { name: "Add schedule for Plans" }));
  const choice = screen.getByRole("combobox", { name: "Frequency" });
  fireEvent.keyDown(choice, { key: "ArrowDown" });
  expect(
    within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual(["Daily", "Weekly"]);
  expect(screen.getByText(/all tabs without their own schedule/u)).toBeDefined();
  fireEvent.click(screen.getByRole("option", { name: "Weekly" }));
  expect(addSchedule).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add weekly schedule" }));
  expect(addSchedule).toHaveBeenCalledWith({
    source: "google_sheets",
    connection: "budget",
    cadence: "weekly",
  });
  expect(await screen.findByText(/Schedule added. It’s off/u)).toBeDefined();
});

test("a row opens the manager preselected and applying requires the reviewed version", async () => {
  const { previewSchedules, applySchedules } = show();
  fireEvent.click(
    await screen.findByRole("button", { name: "How often Orders Refresh runs: Hourly" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Advanced schedule" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Manage schedules" }));
  fireEvent.click(dialog.getByRole("button", { name: "Pause or skip" }));
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  const changes = [{ load: "Orders", schedule: "Orders_refresh", skipNext: true }];
  expect(previewSchedules).toHaveBeenCalledWith({ changes });
  expect(await dialog.findByText("This will increase API use.")).toBeDefined();
  expect(dialog.getByText(/Mon 08:17/u)).toBeDefined();
  expect(applySchedules).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Apply changes" }));
  expect(applySchedules).toHaveBeenCalledWith({ changes }, "reviewed");
  expect(await screen.findByText("Schedule changes verified.")).toBeDefined();
});

async function editOrders() {
  fireEvent.click(await screen.findByRole("button", { name: "Manage schedules" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Manage schedules" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Orders · Refresh/u }));
  return dialog;
}

test("a developer can end a pause without resetting the schedule", async () => {
  const { previewSchedules } = show(true, { pauseUntil: "2090-01-02T06:00:00Z" });
  const dialog = await editOrders();
  fireEvent.click(dialog.getByRole("button", { name: "Pause or skip" }));
  pickChoice(dialog.getByRole("combobox", { name: "Action" }), "End a pause early");
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  expect(previewSchedules).toHaveBeenCalledWith({
    changes: [{ load: "Orders", schedule: "Orders_refresh", resume: true }],
  });
});

test("offers only inputs from the receiving schedule's location", async () => {
  const loads = [
    scheduled("Orders"),
    scheduled("Stock"),
    { ...scheduled("Remote"), location: "elsewhere" },
  ];
  const api = fakeApi({
    ...sampleLoads(),
    listLoads: async () => Promise.resolve({ loads }),
    calendar: async () => Promise.resolve(CALENDAR),
  });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  const dialog = await editOrders();
  fireEvent.click(dialog.getByRole("button", { name: "After loads" }));
  expect(dialog.getByRole("checkbox", { name: "Stock" })).toBeDefined();
  expect(dialog.queryByRole("checkbox", { name: "Remote" })).toBeNull();
  fireEvent.click(dialog.getByRole("checkbox", { name: "Stock" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Remote · Refresh/u }));
  expect(dialog.queryByRole("checkbox", { name: "Stock" })).toBeNull();
  expect(dialog.getByRole("button", { name: "Review changes" }).hasAttribute("disabled")).toBe(
    true,
  );
});

test("editing an existing dependency starts on its inputs instead of replacing it with preset times", async () => {
  show(true, { after: ["Stock"] });
  const dialog = await editOrders();
  expect(dialog.getByRole("button", { name: "After loads", pressed: true })).toBeDefined();
  expect(dialog.getByRole("checkbox", { name: "Stock", checked: true })).toBeDefined();
});

test("custom minutes stay editable through a preset value and don't lose earlier shifts or pauses", async () => {
  const pauseUntil = "2090-01-02T06:00:00Z";
  const { previewSchedules } = show(true, {
    rules: [{ start: "08:00", everyMinutes: 55 }],
    offsetMinutes: 10,
    pauseUntil,
  });
  const dialog = await editOrders();
  const minutes = dialog.getByRole("spinbutton", { name: "Every (minutes)" });
  fireEvent.change(minutes, { target: { value: "5" } });
  expect(dialog.getByRole("spinbutton", { name: "Every (minutes)" })).toBe(minutes);
  fireEvent.change(minutes, { target: { value: "50" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  expect(previewSchedules).toHaveBeenCalledWith({
    changes: [
      {
        load: "Orders",
        schedule: "Orders_refresh",
        calendar: {
          rules: [{ start: "08:00", everyMinutes: 50 }],
          zone: "America/New_York",
          offsetMinutes: 10,
          pauseUntil,
        },
      },
    ],
  });
});

test("an audit may wait for its own regular load but a refresh cannot", async () => {
  const orders = scheduled("Orders");
  orders.schedules.push({
    name: "Orders_daily_audit",
    title: "Daily audit",
    role: "daily_audit",
    when: "Daily at 04:00",
    on: true,
    cron: "0 4 * * *",
    calendar: { cron: "0 4 * * *", zone: "UTC", value: {} },
  });
  const api = fakeApi({
    ...sampleLoads(),
    listLoads: async () => Promise.resolve({ loads: [orders] }),
    calendar: async () => Promise.resolve(CALENDAR),
  });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  fireEvent.click(await screen.findByRole("button", { name: "Manage schedules" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Manage schedules" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Orders · Daily audit/u }));
  fireEvent.click(dialog.getByRole("button", { name: "After loads" }));
  expect(dialog.queryByRole("checkbox", { name: "Orders" })).not.toBeNull();
  fireEvent.click(dialog.getByRole("checkbox", { name: /Orders · Refresh/u }));
  fireEvent.click(dialog.getByRole("button", { name: "After loads" }));
  expect(dialog.queryByRole("checkbox", { name: "Orders" })).toBeNull();
});

test("a window can be changed, disabled, re-enabled and removed without turning off the source", async () => {
  const { previewSchedules } = show();
  fireEvent.click(await screen.findByRole("button", { name: "Manage schedules" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Manage schedules" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Orders · Refresh/u }));
  fireEvent.change(dialog.getByLabelText("Start at"), { target: { value: "00:17" } });
  pickChoice(dialog.getByRole("combobox", { name: "Repeat" }), "Every 4 hours");
  pickChoice(dialog.getByRole("combobox", { name: "On" }), "Weekdays");
  fireEvent.click(dialog.getByRole("button", { name: "Add another time window" }));
  const other = dialog.getByRole("checkbox", { name: "Window 2" });
  fireEvent.click(other);
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  const row = { load: "Orders", schedule: "Orders_refresh" };
  expect(previewSchedules).toHaveBeenCalledWith({
    changes: [
      {
        ...row,
        calendar: {
          zone: "America/New_York",
          rules: [
            { start: "00:17", everyMinutes: 240, weekdays: [1, 2, 3, 4, 5] },
            { start: "18:00", enabled: false },
          ],
        },
      },
    ],
  });
  fireEvent.click(await dialog.findByRole("button", { name: "Back" }));
  fireEvent.click(other);
  expect(dialog.getByRole("checkbox", { name: "Window 2", checked: true })).toBe(other);
  fireEvent.click(dialog.getByRole("button", { name: "Remove window 2" }));
  fireEvent.click(dialog.getByRole("button", { name: "Remove window 1" }));
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  expect(previewSchedules).toHaveBeenLastCalledWith({
    changes: [{ ...row, calendar: { zone: "America/New_York", rules: [] } }],
  });
});

test("the bulk manager can stagger multiple schedules without enabling disabled runs", async () => {
  const { previewSchedules } = show();
  fireEvent.click(await screen.findByRole("button", { name: "Manage schedules" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Manage schedules" }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Orders · Refresh/u }));
  fireEvent.click(dialog.getByRole("checkbox", { name: /Stock · Refresh/u }));
  fireEvent.click(dialog.getByRole("button", { name: "Shift or stagger" }));
  fireEvent.change(dialog.getByLabelText("Shift by (minutes)"), { target: { value: "120" } });
  fireEvent.change(dialog.getByLabelText("Stagger by (minutes)"), { target: { value: "5" } });
  fireEvent.click(dialog.getByRole("button", { name: "Review changes" }));
  expect(previewSchedules).toHaveBeenCalledWith({
    changes: [
      { load: "Orders", schedule: "Orders_refresh", shiftMinutes: 120 },
      { load: "Stock", schedule: "Stock_refresh", shiftMinutes: 125 },
    ],
  });
});
