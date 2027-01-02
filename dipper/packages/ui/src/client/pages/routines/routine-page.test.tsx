import { expect, it } from "bun:test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RoutineRun, RoutineView } from "@dipper/core/browser";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { KEEPER } from "../../../../test/client/chat/sample-keeper.ts";
import { ApiError } from "../../api.ts";
import { RoutinePage } from "./routine-page.tsx";

const TASK_ROUTINE: RoutineView = {
  id: "r-load",
  owner: "sam@acme.com",
  name: "Monday Shopify load",
  kind: "recurring",
  schedule: "0 6 * * 1",
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-05T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  scheduleInWords: "Mondays at 6:00 AM",
  nextRunAt: null,
  conversation: null,
  prompt: null,
  skill: null,
  skillInputs: {},
  task: { name: "command:load.start", input: { load: "shopify" } },
};

const click = async (name: string): Promise<void> => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
};

function open(initial: RoutineView, runs: RoutineRun[] = []) {
  const current = initial;
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    getRoutine: async () => Promise.resolve(current),
    routineRuns: async () => Promise.resolve(runs),
  });
  render(<RoutinePage api={api} id={initial.id} me={KEEPER.email} />);
}

const { task: _task, ...NO_TASK } = TASK_ROUTINE;
const SQL = "SELECT rate AS value,\n  0.02 AS threshold,\n  rate < 0.02 AS triggered\nFROM result";
const ALERT: RoutineView = {
  ...NO_TASK,
  check: {
    query: { measures: ["visits.rate"] },
    sql: SQL,
    ...{ channel: "inbox", note: null, options: {}, app: null },
  },
};

it("says what an alert watches for in words, and keeps its SQL a press away", async () => {
  open({ ...ALERT, checkInWords: "Conversion rate falls below 2%" });
  await screen.findByText("Conversion rate falls below 2%");
  expect(screen.queryByText(/AS triggered/u)).toBeNull();
  await click("Show technical details");
  expect(screen.getByText(/AS triggered/u).textContent).toBe(SQL);
});

it("says why a routine waits for chat", async () => {
  open({ ...NO_TASK, prompt: "Sum up sales.", waiting: "Its AI work waits until chat is on." });
  expect(await screen.findByText("Its AI work waits until chat is on.")).toBeTruthy();
});

it("says why an alert that came true told nobody, and that email can't be picked", async () => {
  const run = (hour: number, check: Partial<NonNullable<RoutineRun["check"]>>): RoutineRun => ({
    ...{ at: `2026-11-05T1${String(hour)}:00:00.000Z`, outcome: "ran" as const },
    ...{ summary: null, error: null, conversation: null, costUsd: null },
    check: { triggered: true, row: null, asOf: null, sent: false, ...check },
  });
  const emailOff = "Email isn't set up for this Dipper.";
  const kept = ALERT.check ? { ...ALERT.check, channel: "email" as const } : null;
  open({ ...ALERT, owner: KEEPER.email, check: kept, emailOff }, [
    run(4, { unsent: "The email couldn't be sent." }),
    // One kept before Dipper recorded why.
    run(3, {}),
    run(2, { sent: true }),
    run(1, { sent: true, unsent: "It's in Inbox, but the email couldn't be sent." }),
  ]);
  expect(await screen.findByText(emailOff)).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Email" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("radio", { name: "Both" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.getAllByRole("row").map((row) => row.lastElementChild?.textContent)).toEqual([
    "Told you",
    "No. The email couldn't be sent.",
    "No",
    "Yes",
    "Yes. It's in Inbox, but the email couldn't be sent.",
  ]);
});

it("tells an admin that someone else's runs are theirs alone, with nothing to retry", async () => {
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    getRoutine: async () => Promise.resolve(TASK_ROUTINE),
    routineRuns: async () =>
      Promise.reject(
        new ApiError("Only a routine's owner can read its runs.", { code: "forbidden" }),
      ),
  });
  render(<RoutinePage api={api} id={TASK_ROUTINE.id} me="lee@acme.com" />);
  expect(await screen.findByText("Only its owner can see its runs.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it("keeps a change still saving on the routine it was made to", async () => {
  const saved = Promise.withResolvers<RoutineView>();
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    getRoutine: async (id) => Promise.resolve({ ...ALERT, id, name: `Alert ${id}` }),
    routineRuns: async () => Promise.resolve([]),
    changeDelivery: async () => saved.promise,
  });
  const page = (id: string) => <RoutinePage api={api} id={id} me={KEEPER.email} />;
  const email = () => screen.getByRole("radio", { name: "Email" }).getAttribute("aria-checked");
  const { rerender } = render(page("one"));
  fireEvent.click(await screen.findByRole("radio", { name: "Email" }));
  await waitFor(() => {
    expect(email()).toBe("true");
  });
  rerender(page("two"));
  await screen.findByRole("heading", { name: "Alert two" });
  expect(email()).toBe("false");
  await act(async () => {
    saved.resolve(ALERT);
    await saved.promise;
  });
  expect(email()).toBe("false");
});
