import { expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { RoutineRun, RoutineTransferInput, RoutineView } from "@dipper/core/browser";
import { CALENDAR, fakeApi } from "../../../../test/client/fake-api.ts";
import { KEEPER } from "../../../../test/client/chat/sample-keeper.ts";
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
  grants: [],
};

const click = async (name: string): Promise<void> => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
};

function open(initial: RoutineView, runs: RoutineRun[] = []) {
  let current = initial;
  const asked: unknown[] = [];
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    whoami: async () => Promise.resolve(KEEPER),
    listMcpServers: async () => Promise.resolve({ servers: [], known: [] }),
    getRoutine: async () => Promise.resolve(current),
    routineRuns: async () => Promise.resolve(runs),
    transferRoutine: async (input: RoutineTransferInput) => {
      asked.push(["transfer", input]);
      current = {
        ...current,
        owner: `routine:${current.id}`,
        workspace: {
          role: input.role,
          groups: [...(input.groups ?? [])],
          scopes: [...(input.scopes ?? [])],
          by: KEEPER.email,
          lent: [],
        },
      };
      return Promise.resolve(current);
    },
    takeRoutine: async (id: string) => {
      asked.push(["take", id]);
      const { workspace: _dropped, ...rest } = current;
      current = { ...rest, owner: KEEPER.email };
      return Promise.resolve(current);
    },
  });
  render(<RoutinePage api={api} id={initial.id} me={KEEPER.email} />);
  return asked;
}

it("lets a developer hand over, change access of, and take back a routine without AI", async () => {
  const asked = open(TASK_ROUTINE);
  await screen.findByText("Monday Shopify load");

  // Hand it over, showing the exact task in the dialog.
  await click("Owned by you");
  await click("Hand it to the workspace…");
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("load.start");
  expect(dialog.textContent).toContain('"load": "shopify"');
  fireEvent.click(screen.getByRole("radio", { name: /Developer/u }));
  await click("Hand it over");

  // Change its access once owned by the workspace.
  await click("Owned by the workspace");
  await click("Change…");
  fireEvent.click(screen.getByRole("checkbox", { name: "finance" }));
  await click("Save");

  // Take it back.
  await click("Owned by the workspace");
  await click("Make it yours…");
  await click("Make it mine");

  expect(asked).toEqual([
    ["transfer", { id: "r-load", role: "developer", groups: [], scopes: [] }],
    ["transfer", { id: "r-load", role: "developer", groups: ["finance"], scopes: [] }],
    ["take", "r-load"],
  ]);
});

it("hides the owner menu for a routine that cannot move to the workspace", async () => {
  open({
    ...TASK_ROUTINE,
    id: "r-apply",
    name: "Pause campaigns",
    task: { name: "command:function.apply", input: { name: "pause_ads" } },
  });
  await screen.findByText("Pause campaigns");
  expect(screen.queryByRole("button", { name: "Owned by you" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Owned by the workspace" })).toBeNull();
});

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

it("says that a check somebody wrote is code", async () => {
  open(ALERT);
  await screen.findByText("Its condition is written as code.");
  expect(screen.queryByText(/AS triggered/u)).toBeNull();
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
