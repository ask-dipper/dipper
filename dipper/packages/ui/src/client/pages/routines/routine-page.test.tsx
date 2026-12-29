import { expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { RoutineTransferInput, RoutineView } from "@dipper/core/browser";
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

function open(initial: RoutineView) {
  let current = initial;
  const asked: unknown[] = [];
  const api = fakeApi({
    calendar: async () => Promise.resolve(CALENDAR),
    whoami: async () => Promise.resolve(KEEPER),
    listMcpServers: async () => Promise.resolve({ servers: [], known: [] }),
    getRoutine: async () => Promise.resolve(current),
    routineRuns: async () => Promise.resolve([]),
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
