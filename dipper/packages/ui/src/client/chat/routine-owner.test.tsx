import { expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { RoutineView, Whoami } from "@dipper/core/browser";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { KEEPER, signInServer } from "../../../test/client/chat/sample-keeper.ts";
import type { RoutineController } from "./chat-controller.ts";
import { ActiveRoutineHeader } from "./routine-header.tsx";

const ROUTINE: RoutineView = {
  id: "r1",
  owner: "sam@acme.com",
  name: "Weekly review",
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-05T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  scheduleInWords: "Mondays at 9:00 AM",
  nextRunAt: null,
  conversation: "c1",
  grants: [],
};

const WORKSPACE: RoutineView = {
  ...ROUTINE,
  owner: "routine:r1",
  workspace: {
    role: "editor",
    groups: ["finance"],
    scopes: [],
    by: "priya@acme.com",
    lent: [{ server: "slack", by: "sam@acme.com" }],
  },
};

const click = async (name: string): Promise<void> => {
  const button = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
};

function open(routine: RoutineView, me: Whoami = KEEPER) {
  const asked: unknown[] = [];
  const none = (): void => undefined;
  const note =
    (what: string) =>
    async (...given: unknown[]): Promise<void> => {
      asked.push([what, ...given]);
      return Promise.resolve();
    };
  const controller: RoutineController = {
    byConversation: new Map(),
    current: routine,
    pendingFollowUps: [],
    busy: undefined,
    error: undefined,
    pause: none,
    resume: none,
    runNow: none,
    remove: none,
    revokeGrant: none,
    transfer: note("transfer"),
    take: note("take"),
    lend: note("lend"),
  };
  const api = fakeChatApi({
    whoami: async () => Promise.resolve(me),
    listMcpServers: async () =>
      Promise.resolve({
        servers: [signInServer("slack", "Slack"), signInServer("notion", "Notion")],
        known: [],
      }),
  });
  render(<ActiveRoutineHeader api={api} routines={controller} running={false} />);
  return asked;
}

it("hands a routine over with the least access unless more is ticked", async () => {
  const asked = open(ROUTINE);
  await click("Owned by you");
  await click("Hand it to the workspace…");
  expect(screen.getByRole("radio", { name: /Viewer/u })).toHaveProperty("checked", true);
  expect(screen.queryByRole("checkbox", { name: "everyone" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "finance" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Slack" }));
  await click("Hand it over");
  expect(asked).toEqual([
    ["transfer", { id: "r1", role: "viewer", groups: ["finance"], scopes: [], lend: ["slack"] }],
  ]);
});

it("offers no handing over to someone who neither builds nor runs the workspace", async () => {
  open(ROUTINE, { ...KEEPER, role: "editor" });
  await click("Owned by you");
  await screen.findByText("This routine is yours");
  expect(screen.queryByRole("button", { name: "Hand it to the workspace…" })).toBeNull();
});

it("offers an admin no role above their own to give", async () => {
  open(ROUTINE, { ...KEEPER, role: "viewer", admin: true });
  await click("Owned by you");
  await click("Hand it to the workspace…");
  expect(screen.getAllByRole("radio")).toHaveLength(1);
});

it("lends a sign-in after saying what it opens, and takes one back at once", async () => {
  const asked = open(WORKSPACE);
  await click("Owned by the workspace");
  await click("Take back your Slack sign-in");
  await click("Lend your Notion sign-in");
  expect(screen.getByText(/may include private channels and pages/u)).toBeDefined();
  await click("Lend mine");
  expect(asked).toEqual([
    ["lend", "r1", "slack", false],
    ["lend", "r1", "notion", true],
  ]);
});

it("makes the workspace's routine the person's own once they confirm", async () => {
  const asked = open(WORKSPACE);
  await click("Owned by the workspace");
  await click("Make it yours…");
  await click("Make it mine");
  expect(asked).toEqual([["take", "r1"]]);
});
