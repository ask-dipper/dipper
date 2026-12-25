// Tests for pausing an alert from the table: it shows at once, and goes back when it is refused.
import type { AlertView } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { useState } from "react";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError } from "../api.ts";
import { AlertTable } from "./table.tsx";

const ALERT: AlertView = {
  id: "low-stock",
  name: "Low stock",
  note: null,
  owner: "maya@acme.com",
  app: null,
  query: { measures: ["orders.count"] },
  sql: "select true",
  schedule: "0 9 * * *",
  scheduleInWords: "Every day at 9 AM",
  channel: "inbox",
  options: {},
  state: "active",
  pausedReason: null,
  createdAt: "2026-12-01T14:00:00.000Z",
  updatedAt: "2026-12-01T14:00:00.000Z",
  lastRun: null,
  nextRunAt: "2026-12-26T14:00:00.000Z",
};

function setup() {
  const asked = Promise.withResolvers<AlertView>();
  const api = fakeApi({ pauseAlert: async () => asked.promise });
  function Page() {
    const [alerts, setAlerts] = useState([ALERT]);
    const clock = { now: new Date("2026-12-25T14:00:00.000Z"), timezone: "America/New_York" };
    return <AlertTable {...{ api, alerts, clock }} change={setAlerts} empty="None" />;
  }
  render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Pause Low stock" }));
  return asked;
}

it("shows an alert paused at once, then as the server left it", async () => {
  const asked = setup();
  expect(screen.getByText("Paused")).toBeDefined();
  await act(async () => {
    asked.resolve({ ...ALERT, state: "paused", nextRunAt: null });
    await asked.promise;
  });
  expect(screen.getByText("Paused")).toBeDefined();
  expect(screen.getByRole("button", { name: "Turn on Low stock" })).toBeDefined();
});

it("shows it active again, with the reason, when the pause is refused", async () => {
  const asked = setup();
  await act(async () => {
    asked.reject(new ApiError("Only its owner can."));
    await asked.promise.catch(() => undefined);
  });
  expect(screen.getByText("Active")).toBeDefined();
  expect(screen.getByText("Only its owner can.")).toBeDefined();
});
