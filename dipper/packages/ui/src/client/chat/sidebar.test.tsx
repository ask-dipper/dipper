import type { ConversationSummary } from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import type { ChatController } from "./chat-controller.ts";
import { ChatPanel } from "./panel.tsx";
import { SIDEBAR_KEY, WIDTH_KEY } from "./width-math.ts";

const NOW = new Date("2026-11-06T18:10:00.000Z");
const none = (): void => undefined;

const CONVERSATIONS: readonly ConversationSummary[] = [
  {
    id: "c1",
    title: "How did last week compare?",
    createdAt: "2026-11-06T18:00:00.000Z",
    updatedAt: "2026-11-06T18:08:00.000Z",
    unread: false,
  },
  {
    id: "c2",
    title: "Which products are driving returns?",
    createdAt: "2026-11-06T17:00:00.000Z",
    updatedAt: "2026-11-06T17:50:00.000Z",
    unread: true,
  },
  {
    id: "c3",
    title: "Weekly revenue brief",
    createdAt: "2026-11-05T14:00:00.000Z",
    updatedAt: "2026-11-05T14:00:00.000Z",
    unread: false,
  },
  {
    id: "c4",
    title: "Why did AOV drop on Tuesday?",
    createdAt: "2026-11-01T14:00:00.000Z",
    updatedAt: "2026-11-01T14:00:00.000Z",
    unread: false,
  },
];

const ROUTINE: RoutineView = {
  id: "r1",
  owner: "sam@acme.com",
  name: "Weekly revenue brief",
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  delivery: "always",
  state: "paused",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-05T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  scheduleInWords: "Mondays at 9:00 AM",
  nextRunAt: null,
  prompt: "Summarize weekly revenue.",
  skill: null,
  skillInputs: {},
  conversation: "c3",
  grants: [],
};

const done = async (): Promise<void> => Promise.resolve();

function makeChat(extra: Partial<ChatController> = {}): ChatController {
  return sampleChatController({
    conversations: CONVERSATIONS,
    current: "c1",
    routines: {
      byConversation: new Map([["c3", ROUTINE]]),
      current: undefined,
      pendingFollowUps: [],
      busy: undefined,
      error: undefined,
      pause: none,
      resume: none,
      runNow: none,
      remove: none,
      revokeGrant: none,
      transfer: done,
      take: done,
      lend: done,
    },
    ...extra,
  });
}

const ORIGINAL_WIDTH = window.innerWidth;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

afterEach(() => {
  window.localStorage.removeItem(WIDTH_KEY);
  window.localStorage.removeItem(SIDEBAR_KEY);
  setViewportWidth(ORIGINAL_WIDTH);
});

describe("chat conversation sidebar", () => {
  it("stays hidden at the default popup width and shows the Recent menu", () => {
    render(<ChatPanel api={fakeChatApi()} chat={makeChat()} onClose={none} now={NOW} />);

    expect(screen.queryByRole("navigation", { name: "Your conversations" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recent, unread reply" })).toBeDefined();
    expect(screen.getByRole("button", { name: "New chat" })).toBeDefined();
  });

  it("searches Recent, filters routines and closes after choosing a conversation", async () => {
    const select = mock<(id: string) => void>(() => undefined);
    render(<ChatPanel api={fakeChatApi()} chat={makeChat({ select })} onClose={none} now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: /^Recent/u }));
    const nav = await screen.findByRole("navigation", { name: "Your conversations" });
    const list = within(nav);
    expect(list.getByText("Yesterday")).toBeTruthy();
    fireEvent.click(list.getByRole("button", { name: "Routines" }));
    expect(list.queryByText("How did last week compare?")).toBeNull();
    const search = list.getByRole("searchbox", { name: "Filter chats" });
    fireEvent.change(search, { target: { value: "returns" } });
    expect(list.getByText("No matching conversations.")).toBeTruthy();
    fireEvent.change(search, { target: { value: "revenue" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    const row = list.getByRole("button", { name: /Recurring routine Weekly revenue brief/u });
    expect(document.activeElement === row).toBe(true);
    fireEvent.click(row);
    expect(select).toHaveBeenCalledWith("c3");
    expect(screen.queryByRole("navigation", { name: "Your conversations" })).toBeNull();
  });

  it("shows when the floating panel is wide enough, hides Recent, and keeps New chat in the header", () => {
    setViewportWidth(1440);
    window.localStorage.setItem(WIDTH_KEY, "840");
    const select = mock<(id: string) => void>(() => undefined);
    render(<ChatPanel api={fakeChatApi()} chat={makeChat({ select })} onClose={none} now={NOW} />);

    const nav = screen.getByRole("navigation", { name: "Your conversations" });
    expect(screen.queryByRole("button", { name: /^Recent/u })).toBeNull();
    expect(screen.getByRole("button", { name: "New chat" })).toBeDefined();
    expect(within(nav).getByText("Today")).toBeDefined();
    expect(within(nav).getByText("Yesterday")).toBeDefined();
    expect(within(nav).getByText("Earlier")).toBeDefined();
    expect(within(nav).getByText("Paused")).toBeDefined();

    fireEvent.click(
      within(nav).getByRole("button", { name: /^Which products are driving returns/u }),
    );
    expect(select).toHaveBeenCalledWith("c2");
  });

  it("filters conversations by search text and by Routines", () => {
    setViewportWidth(1440);
    window.localStorage.setItem(WIDTH_KEY, "840");
    render(<ChatPanel api={fakeChatApi()} chat={makeChat()} onClose={none} now={NOW} />);

    const nav = screen.getByRole("navigation", { name: "Your conversations" });
    fireEvent.click(within(nav).getByRole("button", { name: "Routines" }));
    expect(within(nav).getByText("Weekly revenue brief")).toBeDefined();
    expect(within(nav).queryByText("How did last week compare?")).toBeNull();

    fireEvent.click(within(nav).getByRole("button", { name: "All" }));
    fireEvent.change(within(nav).getByRole("searchbox", { name: "Filter chats" }), {
      target: { value: "aov" },
    });
    expect(within(nav).getByText("Why did AOV drop on Tuesday?")).toBeDefined();
    expect(within(nav).queryByText("How did last week compare?")).toBeNull();
  });

  it("shows in fullscreen expanded mode and toggles open and closed with the header button", () => {
    render(<ChatPanel api={fakeChatApi()} chat={makeChat()} onClose={none} now={NOW} />);

    expect(screen.queryByRole("navigation", { name: "Your conversations" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }));

    expect(screen.getByRole("navigation", { name: "Your conversations" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Recent/u })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hide conversations sidebar" }));
    expect(screen.queryByRole("navigation", { name: "Your conversations" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recent, unread reply" })).toBeDefined();
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe("collapsed");

    fireEvent.click(screen.getByRole("button", { name: "Show conversations sidebar" }));
    expect(screen.getByRole("navigation", { name: "Your conversations" })).toBeDefined();
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe("open");
  });
});
