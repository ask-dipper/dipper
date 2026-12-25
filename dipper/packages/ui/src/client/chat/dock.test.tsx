import type { ConversationSummary, StreamEvent } from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import type { ReactNode } from "react";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { ApiError } from "../api.ts";
import { reportRoutinesChanged } from "../data/change-signal.ts";
import { usePageChat } from "../page-chat.ts";
import type { ChatApi, Watcher } from "./chat-api.ts";
import { useChatDock, WithChat, type DockPerson } from "./dock.tsx";

const PERSON: DockPerson = {
  editor: false,
  copyId: false,
  writesSkills: false,
  makesNotebooks: false,
  pins: { pinned: [], recent: [] },
};

const conversation = (id: string): ConversationSummary => ({
  id,
  title: `Chat ${id}`,
  createdAt: "2026-11-06T18:00:00.000Z",
  updatedAt: "2026-11-06T18:04:00.000Z",
  unread: false,
});

const routine = (id: string, more: Partial<RoutineView> = {}): RoutineView => ({
  id,
  owner: "sam@acme.com",
  name: `Routine ${id}`,
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-15T14:00:00.000Z",
  updatedAt: "2026-12-05T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  scheduleInWords: "Mondays at 9:00 AM",
  nextRunAt: null,
  prompt: "Check sales.",
  skill: null,
  skillInputs: {},
  conversation: id,
  grants: [],
  ...more,
});

function Page(): ReactNode {
  const chat = usePageChat();
  return (
    <>
      {chat?.failed === undefined ? null : (
        <button type="button" onClick={chat.failed.retry}>
          Retry: {chat.failed.message}
        </button>
      )}
      <button type="button" onClick={() => chat?.ask({ text: "hello" })}>
        Ask
      </button>
      {chat?.conversations?.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => {
            chat.open(id);
          }}
        >
          Open {title}
        </button>
      ))}
    </>
  );
}

/** The shell with chat, how often the shell drew, and the open conversation's stream. */
function shellWith(calls: Partial<ChatApi>) {
  const draws = vi.fn();
  const watchers = new Map<string, Watcher>();
  const api = fakeChatApi({
    list: async () => Promise.resolve([conversation("c1"), conversation("c2")]),
    watch: (id, watcher) => {
      watchers.set(id, watcher);
      queueMicrotask(watcher.onOpen);
      return () => undefined;
    },
    ...calls,
  });
  function Shell(): ReactNode {
    draws();
    return (
      <WithChat dock={useChatDock(api, PERSON)} path="/">
        <Page />
      </WithChat>
    );
  }
  render(<Shell />);
  const stream = (id: string, event: StreamEvent): void => {
    act(() => {
      watchers.get(id)?.onEvent(event);
    });
  };
  return { draws, stream };
}

const open = async (id: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: `Open Chat ${id}` }));
};
const header = async (id: string) =>
  within(await screen.findByRole("region", { name: `Routine Routine ${id}` }));

it("doesn't draw the shell again as a reply streams in", async () => {
  const { draws, stream } = shellWith({});
  await open("c1");
  await screen.findByRole("textbox");
  stream("c1", { type: "run_start" });
  const before = draws.mock.calls.length;
  for (const delta of ["Revenue ", "was ", "up."]) {
    stream("c1", { type: "text", delta });
  }
  await screen.findByText(/Revenue was up/);
  expect(draws).toHaveBeenCalledTimes(before);
});

it("asks from a page in a new chat, whatever the open one was set to", async () => {
  const create = vi.fn(async () => Promise.resolve(conversation("c3")));
  const send = vi.fn(async () => Promise.resolve());
  shellWith({
    create,
    send,
    get: async (id) => Promise.resolve({ ...conversation(id), history: [], questions: [] }),
  });
  await open("c1");
  await screen.findByRole("textbox");
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  await waitFor(() => {
    expect(send).toHaveBeenCalledWith("c3", expect.objectContaining({ text: "hello" }));
  });
  expect(create.mock.calls).toEqual([[]]);
});

it("shows a paused routine at once, and an error only where it began", async () => {
  const reads: PromiseWithResolvers<RoutineView[]>[] = [];
  const pause = vi.fn(async (id: string) =>
    id === "c1"
      ? Promise.resolve(routine("c1", { state: "paused" }))
      : Promise.reject(new ApiError("Dagster is down.", { code: "upstream" })),
  );
  shellWith({
    listRoutines: async () => {
      const read = Promise.withResolvers<RoutineView[]>();
      reads.push(read);
      return read.promise;
    },
    pauseRoutine: pause,
  });
  await waitFor(() => {
    expect(reads).toHaveLength(1);
  });
  reads[0]?.resolve([routine("c1"), routine("c2")]);
  await open("c1");
  // A list read before the pause must not put the routine back.
  act(() => {
    reportRoutinesChanged();
  });
  fireEvent.click((await header("c1")).getByRole("button", { name: "Pause routine" }));
  await (await header("c1")).findByText("Paused");
  await act(async () => {
    reads[1]?.resolve([routine("c1"), routine("c2")]);
    await Promise.resolve();
  });
  expect((await header("c1")).getByText("Paused")).toBeDefined();
  // A failed reload keeps the list, whatever the reason.
  act(() => {
    reportRoutinesChanged();
  });
  await act(async () => {
    reads.at(-1)?.reject(new ApiError("Sign in again.", { code: "unauthorized" }));
    await Promise.resolve();
  });
  expect((await header("c1")).getByText("Paused")).toBeDefined();

  await open("c2");
  fireEvent.click((await header("c2")).getByRole("button", { name: "Pause routine" }));
  expect((await (await header("c2")).findByRole("alert")).textContent).toBe("Dagster is down.");
  await open("c1");
  expect((await header("c1")).queryByRole("alert")).toBeNull();
  await open("c2");
  expect((await header("c2")).getByRole("alert")).toBeDefined();
});

it("offers the conversations again after a failed load, then keeps them through another", async () => {
  const failure = new ApiError("Chat is resting.", { code: "unauthorized" });
  const list = vi
    .fn<ChatApi["list"]>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce([conversation("c1")])
    .mockRejectedValue(failure);
  shellWith({ list });
  fireEvent.click(await screen.findByRole("button", { name: "Retry: Chat is resting." }));
  await open("c1");
  await screen.findByRole("textbox");
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  await waitFor(() => {
    expect(list.mock.calls.length).toBeGreaterThan(2);
  });
  expect(screen.getByRole("button", { name: "Open Chat c1" })).toBeDefined();
});
