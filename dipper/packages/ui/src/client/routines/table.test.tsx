// Tests for pausing a routine from the table: it shows at once, and goes back when it is refused.
import type { RoutineView } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { useState } from "react";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError } from "../api.ts";
import { kindOf, RoutineTable } from "./table.tsx";

const ROUTINE: RoutineView = {
  id: "low-stock",
  name: "Low stock",
  owner: "maya@acme.com",
  kind: "recurring",
  check: {
    query: { measures: ["orders.count"] },
    sql: "select true",
    channel: "inbox",
    note: null,
    options: {},
    app: null,
  },
  schedule: "0 9 * * *",
  scheduleInWords: "Every day at 9 AM",
  runAt: null,
  prompt: null,
  skill: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-12-01T14:00:00.000Z",
  updatedAt: "2026-12-01T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  nextRunAt: "2026-12-26T14:00:00.000Z",
};

function setup() {
  const asked = Promise.withResolvers<RoutineView>();
  const api = fakeApi({ pauseRoutine: async () => asked.promise });
  function Page() {
    const [routines, setRoutines] = useState([ROUTINE]);
    const clock = { now: new Date("2026-12-25T14:00:00.000Z"), timezone: "America/New_York" };
    return <RoutineTable {...{ api, routines, clock }} change={setRoutines} empty="None" />;
  }
  render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Pause Low stock" }));
  return asked;
}

it("shows a routine paused at once, then as the server left it", async () => {
  const asked = setup();
  expect(screen.getByText("Paused")).toBeDefined();
  await act(async () => {
    asked.resolve({ ...ROUTINE, state: "paused", nextRunAt: null });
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

it("says what each routine does, unless only its owner may know", () => {
  const { prompt: _prompt, skill: _skill, ...theirs } = ROUTINE;
  const doing = { name: "function:workspace.weekly", input: {} };
  expect(kindOf(ROUTINE)).toBe("Alert");
  expect(kindOf({ ...ROUTINE, check: null, prompt: "What sold?" })).toBe("Runs in a chat");
  expect(kindOf({ ...ROUTINE, task: doing })).toBe("Runs a task when its check turns true");
  expect(kindOf(theirs)).toBeUndefined();
});

it("says a routine waits for chat, and why", () => {
  const waiting = "Its AI work waits until chat is on. An admin turned AI chat off.";
  const clock = { now: new Date("2026-12-25T14:00:00.000Z"), timezone: "America/New_York" };
  render(
    <RoutineTable
      {...{ clock, api: fakeApi({}), routines: [{ ...ROUTINE, waiting }] }}
      change={() => undefined}
      empty="None"
    />,
  );
  expect(screen.getByText("Waiting for chat")).toBeDefined();
  expect(screen.getByText(waiting)).toBeDefined();
  expect(screen.queryByText("Active")).toBeNull();
});
