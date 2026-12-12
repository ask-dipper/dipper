import type { AlertRun, AlertView } from "@dipper/core/browser";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { ApiError, type Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AlertPage } from "./alert-page.tsx";
import { AlertsPage } from "./alerts.tsx";
import { AllAlertsSection } from "../settings/alerts.tsx";

// Wednesday, Nov 18, 2026, 9:30 AM in New York.
const NOW = new Date("2026-11-18T14:30:00.000Z");

const REVENUE: AlertView = {
  id: "a1",
  owner: "sam@acme.com",
  name: "Net revenue above 50k",
  note: "Check the Meta campaigns",
  query: { measures: ["orders.net_revenue"] },
  sql: "SELECT orders_net_revenue > 50000 AS triggered FROM result",
  schedule: "0 9 * * 1-5",
  channel: "email",
  options: {},
  app: "weekly-sales",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-01T14:00:00.000Z",
  lastRun: { at: "2026-11-18T14:00:00.000Z", outcome: "true" },
  scheduleInWords: "Weekdays at 9:00 AM",
  nextRunAt: "2026-11-19T14:00:00.000Z",
};

const ROAS: AlertView = {
  ...REVENUE,
  id: "a2",
  owner: "li@acme.com",
  name: "ROAS under 2",
  note: null,
  app: null,
  state: "paused",
  pausedReason: "Its check failed on every run for 7 days.",
  lastRun: null,
  scheduleInWords: "Daily at 6:00 AM",
  nextRunAt: null,
};

const RUNS: AlertRun[] = [
  {
    at: "2026-11-18T14:00:00.000Z",
    outcome: "true",
    row: { value: 60_112, threshold: 50_000, triggered: true },
    asOf: "2026-11-18T05:00:00.000Z",
    error: null,
    sent: true,
  },
  {
    at: "2026-11-17T14:00:00.000Z",
    outcome: "failed",
    row: null,
    asOf: null,
    error: "Cube sent a reply Dipper can't read.",
    sent: false,
  },
];

function acme(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listAlerts: async () => Promise.resolve([REVENUE, ROAS]),
    getAlert: async () => Promise.resolve(REVENUE),
    alertRuns: async () => Promise.resolve(RUNS),
    calendar: async () => Promise.resolve(CALENDAR),
    ...commands,
  });
}

const cells = (row: HTMLElement | null) =>
  within(row ?? document.body)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

beforeEach(() => {
  document.title = "Dipper";
});

test("lists the person's alerts with state, schedule in words, last run, and next run", async () => {
  const listAlerts = vi.fn(async () => Promise.resolve([REVENUE, ROAS]));
  render(<AlertsPage api={acme({ listAlerts })} now={NOW} />);
  const first = (await screen.findByText("Net revenue above 50k")).closest("tr");
  expect(cells(first).slice(0, 5)).toEqual([
    "Net revenue above 50k",
    "Active",
    "Weekdays at 9:00 AM",
    "True, 9:00 AM",
    "Nov 19, 9:00 AM",
  ]);
  const second = screen.getByText("ROAS under 2").closest("tr");
  expect(cells(second).slice(1, 5)).toEqual([
    "PausedIts check failed on every run for 7 days.",
    "Daily at 6:00 AM",
    "Not yet",
    "–",
  ]);
  expect(listAlerts).toHaveBeenCalledWith(false);
  expect(document.title).toBe("Alerts · Dipper");
  expect(screen.getByRole("link", { name: "Net revenue above 50k" }).getAttribute("href")).toBe(
    "/alerts/a1",
  );
});

test("says so when the person has no alerts", async () => {
  render(<AlertsPage api={acme({ listAlerts: async () => Promise.resolve([]) })} now={NOW} />);
  expect(await screen.findByText("You have no alerts yet.")).toBeDefined();
});

test("pauses an alert and turns one back on", async () => {
  const pauseAlert = vi.fn(async () =>
    Promise.resolve<AlertView>({ ...REVENUE, state: "paused", nextRunAt: null }),
  );
  const resumeAlert = vi.fn(async () =>
    Promise.resolve<AlertView>({ ...ROAS, state: "active", pausedReason: null }),
  );
  render(<AlertsPage api={acme({ pauseAlert, resumeAlert })} now={NOW} />);
  fireEvent.click(await screen.findByRole("button", { name: "Pause Net revenue above 50k" }));
  expect(
    await screen.findByRole("button", { name: "Turn on Net revenue above 50k" }),
  ).toBeDefined();
  expect(pauseAlert).toHaveBeenCalledWith("a1");
  fireEvent.click(screen.getByRole("button", { name: "Turn on ROAS under 2" }));
  expect(await screen.findByRole("button", { name: "Pause ROAS under 2" })).toBeDefined();
  expect(resumeAlert).toHaveBeenCalledWith("a2");
});

test("shows the server's state after a local pause and a later refresh", async () => {
  const listAlerts = vi.fn<Api["listAlerts"]>().mockResolvedValue([REVENUE]);
  const pauseAlert = vi.fn<Api["pauseAlert"]>().mockResolvedValue({ ...REVENUE, state: "paused" });
  render(<AlertsPage now={NOW} api={acme({ listAlerts, pauseAlert })} />);
  fireEvent.click(await screen.findByRole("button", { name: /Pause/ }));
  expect(await screen.findByText("Paused")).toBeDefined();
  listAlerts.mockResolvedValue([{ ...REVENUE, name: "Updated alert" }]);
  act(reportWrote);
  expect(await screen.findByText("Updated alert")).toBeDefined();
  expect(screen.getByText("Active")).toBeDefined();
});

test("asks before removing an alert, and says why one couldn't be removed", async () => {
  const removeAlert = vi
    .fn<(id: string) => Promise<void>>()
    .mockRejectedValueOnce(new ApiError("The database is down."))
    .mockResolvedValue(undefined);
  render(<AlertsPage api={acme({ removeAlert })} now={NOW} />);
  fireEvent.click(await screen.findByRole("button", { name: "Remove ROAS under 2" }));
  expect(removeAlert).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove ROAS under 2" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The database is down.");
  fireEvent.click(screen.getByRole("button", { name: "Remove ROAS under 2" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
  await eventually(() => {
    expect(screen.queryByText("ROAS under 2")).toBeNull();
  });
  expect(screen.getByText("Net revenue above 50k")).toBeDefined();
});

test("shows one alert with its check and its runs", async () => {
  render(<AlertPage id="a1" api={acme()} now={NOW} />);
  const about = within(await screen.findByRole("region", { name: "About this alert" }));
  expect(about.getByRole("heading", { level: 1 }).textContent).toBe("Net revenue above 50k");
  expect(about.getByText("Check the Meta campaigns")).toBeDefined();
  expect(about.getByText("Weekdays at 9:00 AM")).toBeDefined();
  expect(
    about.getByText("SELECT orders_net_revenue > 50000 AS triggered FROM result"),
  ).toBeDefined();
  expect(about.getByRole("link", { name: "Open its app" }).getAttribute("href")).toBe(
    "/apps/weekly-sales",
  );
  const runs = within(screen.getByRole("region", { name: "Runs" }));
  const rows = await runs.findAllByRole("row");
  expect(rows.slice(1).map(cells)).toEqual([
    ["9:00 AM", "True", "value: 60,112, threshold: 50,000", "Sent"],
    ["Nov 17, 9:00 AM", "Failed", "Cube sent a reply Dipper can't read.", "–"],
  ]);
  expect(document.title).toBe("Net revenue above 50k · Alerts · Dipper");
});

test("shows an admin someone's alert without its runs", async () => {
  const alertRuns = async () =>
    Promise.reject(new ApiError("Only an alert's owner can read its runs."));
  render(<AlertPage id="a1" api={acme({ alertRuns })} now={NOW} />);
  expect(await screen.findByText("Only an alert's owner can read its runs.")).toBeDefined();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Net revenue above 50k");
});

test("lists everyone's alerts for an admin, who pauses and removes but doesn't turn on", async () => {
  const listAlerts = vi.fn(async () => Promise.resolve([REVENUE, ROAS]));
  render(<AllAlertsSection api={acme({ listAlerts })} />);
  const row = (await screen.findByText("ROAS under 2")).closest("tr");
  expect(cells(row)[1]).toBe("li@acme.com");
  expect(listAlerts).toHaveBeenCalledWith(true);
  expect(screen.getByRole("button", { name: "Pause Net revenue above 50k" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Turn on ROAS under 2" })).toBeNull();
  expect(screen.getByRole("button", { name: "Remove ROAS under 2" })).toBeDefined();
});
