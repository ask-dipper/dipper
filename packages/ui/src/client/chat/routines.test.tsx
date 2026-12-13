import type { ConversationDetail, ConversationSummary } from "@dipper/agent/browser";
import type { Rating, RoutineGrant, RoutineView } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
import { ApiError } from "../api.ts";
import type { ChatApi, Watcher } from "./chat-api.ts";
import { AnswerToolsProvider, PLAIN_LOOK } from "./answer-tools.ts";
import { createChatSession } from "./chat-session.ts";
import { FeedbackProvider } from "./feedback-tools.ts";
import { ChatPanel } from "./panel.tsx";
import type { ChatView } from "./state.ts";
import { EMPTY_VIEW } from "./state.ts";
import type { ChatController } from "./use-chat.ts";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

const NOW = new Date("2026-12-06T15:00:00.000Z");

const GRANT: RoutineGrant = {
  id: "g-1",
  command: "app.publish",
  target: "weekly-sales",
  label: "Publish app weekly-sales",
  grantedAt: "2026-11-28T14:00:00.000Z",
};

function routine(overrides: Partial<RoutineView> = {}): RoutineView {
  return {
    id: "r-1",
    owner: "sam@acme.com",
    name: "Monday sales briefing",
    kind: "recurring",
    schedule: "0 9 * * 1",
    runAt: null,
    delivery: "always",
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-15T14:00:00.000Z",
    updatedAt: "2026-12-05T14:00:00.000Z",
    lastRun: null,
    spendUsd: 0.12,
    scheduleInWords: "Mondays at 9:00 AM",
    nextRunAt: "2026-12-07T14:00:00.000Z",
    prompt: "Summarize weekly net revenue.",
    skill: null,
    skillInputs: {},
    conversation: "c-r1",
    grants: [GRANT],
    ...overrides,
  };
}

function convSummary(id: string, title: string, unread = false): ConversationSummary {
  return {
    id,
    title,
    createdAt: "2026-11-15T14:00:00.000Z",
    updatedAt: "2026-12-06T14:00:00.000Z",
    unread,
  };
}

function PanelWithRoutines({
  api,
  current,
  conversations,
  view,
  onRemove,
  onSelect,
}: {
  readonly api: ChatApi;
  readonly current: string;
  readonly conversations: readonly ConversationSummary[];
  readonly view: Partial<ChatView>;
  readonly onRemove?: (id: string) => Promise<void>;
  readonly onSelect?: (id: string) => void;
}) {
  const session = useMemo(() => {
    const created = createChatSession({ api });
    created.select(current);
    return created;
  }, [api, current]);
  useLayoutEffect(() => session.connect(), [session]);
  const { routines } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const noop = (): void => undefined;
  const chat: ChatController = {
    conversations,
    listed: true,
    listFailure: undefined,
    refresh: noop,
    readAgain: noop,
    current,
    view: { ...EMPTY_VIEW, conversation: current, ...view },
    routines,
    send: noop,
    answer: async () => Promise.resolve(),
    stop: noop,
    withdraw: noop,
    retry: undefined,
    select: onSelect ?? noop,
    startNew: noop,
    remove: onRemove ?? (async () => Promise.resolve()),
  };
  return (
    <FeedbackProvider value={{ ratings: new Map(), rate: async () => Promise.resolve() }}>
      <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK } }}>
        <ChatPanel api={api} chat={chat} now={NOW} onClose={noop} />
      </AnswerToolsProvider>
    </FeedbackProvider>
  );
}

describe("Routines chat UI", () => {
  beforeEach(() => {
    spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
  });

  function drawRoutine(overrides: Partial<ChatApi>, view: Partial<ChatView> = {}) {
    render(
      <PanelWithRoutines
        api={fakeChatApi({
          listRoutines: vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([routine()]),
          ...overrides,
        })}
        current="c-r1"
        conversations={[convSummary("c-r1", "Monday sales briefing")]}
        view={view}
      />,
    );
  }

  it("shows the routine schedule and starts a manual run", async () => {
    const runRoutine = vi
      .fn<ChatApi["runRoutine"]>()
      .mockResolvedValue({ id: "r-1", conversation: "c-r1", status: "started" });
    drawRoutine(
      { runRoutine },
      {
        history: [
          { type: "dipper", text: "Monday, Dec 7 · 9:00 AM", at: "2026-12-07T14:00:00.000Z" },
          { type: "agent", text: "Weekly revenue grew 9%." },
        ],
      },
    );

    const header = await screen.findByRole("region", { name: "Routine Monday sales briefing" });
    expect(header.textContent).toContain("Mondays at 9:00 AM");
    expect(header.textContent).toContain("Next Tomorrow, 9:00 AM");
    expect(screen.getByRole("textbox", { name: "Steer this routine…" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Run routine now" }));
    await waitFor(() => {
      expect(runRoutine).toHaveBeenCalledExactlyOnceWith("r-1");
    });
  });

  it("updates the controls as a routine is paused and resumed", async () => {
    const pauseRoutine = vi
      .fn<ChatApi["pauseRoutine"]>()
      .mockResolvedValue(routine({ state: "paused", nextRunAt: null }));
    const resumeRoutine = vi.fn<ChatApi["resumeRoutine"]>().mockResolvedValue(routine());
    drawRoutine({ pauseRoutine, resumeRoutine });

    fireEvent.click(await screen.findByRole("button", { name: "Pause routine" }));
    const resume = await screen.findByRole("button", { name: "Resume routine" });
    expect(pauseRoutine).toHaveBeenCalledExactlyOnceWith("r-1");
    expect(screen.getByText("Paused")).toBeDefined();
    fireEvent.click(resume);
    expect(await screen.findByRole("button", { name: "Pause routine" })).toBeDefined();
    expect(resumeRoutine).toHaveBeenCalledExactlyOnceWith("r-1");
  });

  it("lists the routine's grants and updates the popover after a revoke", async () => {
    const pending = Promise.withResolvers<RoutineView>();
    const revokeRoutineGrant = vi
      .fn<ChatApi["revokeRoutineGrant"]>()
      .mockReturnValue(pending.promise);
    drawRoutine({ revokeRoutineGrant });

    fireEvent.click(await screen.findByRole("button", { name: "Routine permissions (1)" }));
    expect(await screen.findByText("Publish app weekly-sales")).toBeDefined();
    const revoke = screen.getByRole("button", { name: "Revoke Publish app weekly-sales" });
    fireEvent.click(revoke);
    expect(revoke.textContent).toBe("Revoking…");
    expect(revoke.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Pause routine" }).hasAttribute("disabled")).toBe(
      true,
    );
    pending.resolve(routine({ grants: [] }));
    expect(await screen.findByText(/No standing permissions yet/)).toBeDefined();
    expect(screen.getByRole("button", { name: "Pause routine" }).hasAttribute("disabled")).toBe(
      false,
    );
    expect(revokeRoutineGrant).toHaveBeenCalledExactlyOnceWith("r-1", "g-1");
  });

  it("shows inline error when a routine action fails", async () => {
    const active = routine();
    const api = fakeChatApi({
      listRoutines: vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([active]),
      pauseRoutine: vi.fn<ChatApi["pauseRoutine"]>().mockRejectedValue(new ApiError("Server busy")),
    });
    render(
      <PanelWithRoutines
        api={api}
        current="c-r1"
        conversations={[convSummary("c-r1", "Monday sales briefing")]}
        view={{}}
      />,
    );
    await screen.findByRole("region", { name: "Routine Monday sales briefing" });
    fireEvent.click(screen.getByRole("button", { name: "Pause routine" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Server busy");
    });
  });

  it("marks recurring and paused routines in Recent and warns when removing an active routine conversation", async () => {
    const active = routine({ id: "r-a", name: "Sales", conversation: "c-a", grants: [] });
    const paused = routine({
      id: "r-p",
      name: "Margin",
      conversation: "c-p",
      state: "paused",
      nextRunAt: null,
      grants: [],
    });
    const api = fakeChatApi({
      listRoutines: vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([active, paused]),
    });
    render(
      <PanelWithRoutines
        api={api}
        current="c-a"
        conversations={[
          convSummary("c-a", "Sales"),
          convSummary("c-p", "Margin"),
          convSummary("c-plain", "Quick ad-hoc ask", true),
        ]}
        view={{}}
      />,
    );

    await screen.findByRole("region", { name: "Routine Sales" });
    const recentBtn = screen.getByRole("button", { name: "Recent, unread reply" });
    fireEvent.pointerDown(recentBtn);
    fireEvent.click(recentBtn);

    const marks = await screen.findAllByText("Recurring routine");
    expect(marks).toHaveLength(2);
    expect(screen.getAllByText("Paused").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from history…" }));
    expect(await screen.findByText(/its recurring routine will pause/i)).toBeDefined();
  });

  it("renders visual dividers, collapses quiet runs, and paginates earlier runs without breaking rating indices", async () => {
    const rate = vi
      .fn<(answer: number, rating: Rating, comment: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    const history = [
      ...Array.from({ length: 6 }, (_, i) => [
        {
          type: "dipper" as const,
          text: `Nov ${String(i + 20)} · 9:00 AM · Nothing new`,
          at: `2026-11-${String(i + 20)}T14:00:00.000Z`,
          quiet: true,
        },
        { type: "tool" as const, callId: `qt-${String(i)}`, tool: "web.read" },
        { type: "tool_result" as const, callId: `qt-${String(i)}`, ok: true },
        { type: "agent" as const, text: `Quiet check ${String(i + 1)} clean.` },
      ]).flat(),
      { type: "dipper" as const, text: "Sunday, Dec 6 · 9:00 AM", at: "2026-12-06T14:00:00.000Z" },
      { type: "agent" as const, text: "Weekend revenue climbed 14%." },
      {
        type: "dipper" as const,
        text: "Monday, Dec 7 · 9:00 AM — paused: Skipped for 7 days.",
      },
    ];

    const api = fakeChatApi({
      listRoutines: vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([]),
    });
    const chat: ChatController = {
      conversations: [convSummary("c-long", "Release watch")],
      listed: true,
      listFailure: undefined,
      refresh: () => undefined,
      readAgain: () => undefined,
      current: "c-long",
      view: { ...EMPTY_VIEW, conversation: "c-long", history },
      send: () => undefined,
      answer: async () => Promise.resolve(),
      stop: () => undefined,
      withdraw: () => undefined,
      retry: undefined,
      select: () => undefined,
      startNew: () => undefined,
      remove: async () => Promise.resolve(),
    };
    render(
      <FeedbackProvider value={{ ratings: new Map(), rate }}>
        <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK } }}>
          <ChatPanel api={api} chat={chat} now={NOW} onClose={() => undefined} />
        </AnswerToolsProvider>
      </FeedbackProvider>,
    );

    // Date divider renders as a separator while unrun Dipper pause note renders Dipper bird note.
    expect(
      screen
        .getAllByRole("separator")
        .some((el) => el.textContent.includes("Sunday, Dec 6 · 9:00 AM")),
    ).toBe(true);
    expect(screen.getByText(/Monday, Dec 7 · 9:00 AM — paused/)).toBeDefined();

    // 7 runs total, 5 visible initially -> 2 earlier hidden; newest quiet runs are collapsed.
    expect(screen.queryByText("Quiet check 1 clean.")).toBeNull();
    expect(screen.queryByText("Quiet check 5 clean.")).toBeNull();
    const showMore = screen.getByRole("button", { name: /Show earlier runs \(2 more\)/ });
    fireEvent.click(showMore);

    // Expanding a revealed quiet run shows its ActivityLine and reply text.
    const dec20Toggle = screen.getByRole("button", { name: /Nov 20 · 9:00 AM · Nothing new/ });
    expect(dec20Toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(dec20Toggle);
    expect(dec20Toggle.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText(/View activity · 1 step/)).toBeDefined();
    expect(screen.getByText("Quiet check 1 clean.")).toBeDefined();

    // Rating answer inside revealed run still uses its conversation-wide index (0 for the first run).
    const [firstUp] = screen.getAllByRole("button", { name: "Good answer" });
    if (firstUp === undefined) {
      throw new Error("Expected Good answer button");
    }
    fireEvent.click(firstUp);
    await screen.findByRole("textbox", { name: "Comment (optional)" });
    fireEvent.click(screen.getByText("Send", { selector: "button[type='submit']" }));
    await waitFor(() => {
      expect(rate).toHaveBeenCalledWith(0, "up", "");
    });
  });

  it("shows pending one-off follow-up bar above AskBox and removes it on Cancel", async () => {
    const oneOff = routine({
      id: "r-one",
      name: "Traffic follow-up",
      kind: "one_off",
      schedule: null,
      runAt: "2026-12-07T14:00:00.000Z",
      nextRunAt: "2026-12-07T14:00:00.000Z",
      scheduleInWords: "Once on Dec 7, 2026, 9:00 AM",
      conversation: "c-chat",
      prompt: "Check whether traffic normalized.",
      grants: [],
    });
    const removeRoutine = vi.fn<ChatApi["removeRoutine"]>().mockResolvedValue(undefined);
    const api = fakeChatApi({
      listRoutines: vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([oneOff]),
      removeRoutine,
    });
    render(
      <PanelWithRoutines
        api={api}
        current="c-chat"
        conversations={[convSummary("c-chat", "Launch traffic")]}
        view={{
          history: [
            { type: "person", text: "Track launch today." },
            { type: "agent", text: "Will do." },
          ],
        }}
      />,
    );

    const schedule = await screen.findByText(/Follow-up scheduled for/);
    expect(schedule.textContent).toBe("Follow-up scheduled for Tomorrow, 9:00 AM");
    expect(screen.getByText("Check whether traffic normalized.")).toBeDefined();
    // Not a recurring routine conversation, so no RoutineHeader and regular placeholder.
    expect(screen.queryByRole("region", { name: /^Routine / })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Ask a follow-up…" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel follow-up Traffic follow-up" }));
    await waitFor(() => {
      expect(removeRoutine).toHaveBeenCalledExactlyOnceWith("r-one");
    });
    expect(screen.queryByText(/Follow-up scheduled for/)).toBeNull();
  });

  it("degrades silently if routine.list fails and refreshes routines on questions_closed and routine tool writes", async () => {
    const failingList = fakeChat(true, {
      listRoutines: vi.fn<ChatApi["listRoutines"]>().mockRejectedValue(new Error("No Postgres")),
    });
    const { unmount } = show(failingList);
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    await waitFor(() => {
      expect(failingList.api.listRoutines).toHaveBeenCalledOnce();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    const detail: ConversationDetail = {
      id: "c1",
      title: "Release watch",
      createdAt: "2026-12-01T14:00:00.000Z",
      updatedAt: "2026-12-01T14:00:00.000Z",
      unread: false,
      history: [],
      questions: [],
    };
    const listRoutines = vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([]);
    let activeWatcher: Watcher | undefined;
    const chat = fakeChat(true, {
      listRoutines,
      get: vi.fn<ChatApi["get"]>().mockResolvedValue(detail),
      watch: vi.fn((_id: string, watcher: Watcher) => {
        activeWatcher = watcher;
        return () => undefined;
      }),
    });
    await ask(chat, "Watch releases every weekday");
    act(() => {
      activeWatcher?.onOpen();
    });
    await waitFor(() => {
      expect(listRoutines).toHaveBeenCalled();
    });
    const before = listRoutines.mock.calls.length;

    act(() => {
      activeWatcher?.onEvent({ type: "questions_closed", id: "q1", by: "sam@acme.com" });
    });
    await waitFor(() => {
      expect(listRoutines.mock.calls.length).toBeGreaterThan(before);
    });
    const afterQuestions = listRoutines.mock.calls.length;

    act(() => {
      activeWatcher?.onEvent({
        type: "tool_end",
        callId: "t1",
        tool: "routine.create",
        ok: true,
        wrote: true,
      });
    });
    await waitFor(() => {
      expect(listRoutines.mock.calls.length).toBeGreaterThan(afterQuestions);
    });
  });
});
