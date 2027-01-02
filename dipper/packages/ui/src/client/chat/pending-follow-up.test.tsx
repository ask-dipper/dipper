import type { RoutineView } from "@dipper/core/browser";
import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, jest } from "bun:test";
import { PendingFollowUpList } from "./pending-follow-up.tsx";

afterEach(() => {
  jest.useRealTimers();
});

const FOLLOW_UP: RoutineView = {
  id: "r1",
  owner: "sam@acme.com",
  name: "Check again",
  kind: "one_off",
  schedule: null,
  runAt: "2026-12-11T14:00:00.000Z",
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-12-10T14:00:00.000Z",
  updatedAt: "2026-12-10T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  scheduleInWords: "Once",
  nextRunAt: "2026-12-11T14:00:00.000Z",
  prompt: "Check again.",
  skill: null,
  skillInputs: {},
  conversation: "c1",
};

it("says today once the day a follow-up runs has come", () => {
  jest.useFakeTimers({ now: new Date("2026-12-11T04:30:00.000Z") });
  render(
    <PendingFollowUpList followUps={[FOLLOW_UP]} busy={undefined} onCancel={() => undefined} />,
  );
  expect(screen.getByText("Tomorrow, 9:00 AM")).toBeDefined();
  act(() => {
    jest.advanceTimersByTime(60 * 60_000);
  });
  expect(screen.getByText("Today, 9:00 AM")).toBeDefined();
});
