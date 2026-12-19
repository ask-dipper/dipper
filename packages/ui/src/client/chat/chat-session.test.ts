import type { Speed } from "@dipper/agent/browser";
import type { RoutineGrant, RoutineView } from "@dipper/core/browser";

import { describe, expect, it, onTestFinished, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { fakeTimers, restoreClock, currentClock } from "../../../../../scripts/test/clock.ts";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { ApiError } from "../api.ts";
import type { ChatApi, Watcher } from "./chat-api.ts";
import { createChatSession } from "./chat-session.ts";

const SPEEDS: Speed[] = ["standard", "fast", "ultrafast"];

const OTHER = { ...DETAIL, id: "c2" };
const LEVELS = ["off", "low", "medium", "high"] as const;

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
    conversation: DETAIL.id,
    grants: [GRANT],
    ...overrides,
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

describe("ChatSession (plain Node)", () => {
  it("uses the selected model and its reasoning choices for the first send", async () => {
    const create = vi.fn(fakeChatApi().create);
    const detail = Promise.withResolvers<typeof DETAIL>();
    const session = createChatSession({
      api: fakeChatApi({
        create,
        get: async () => detail.promise,
        models: async () =>
          Promise.resolve([
            { id: "gpt-6.2-sol", thinking: { default: "low", levels: ["low", "high"] } },
            { id: "gpt-6.3-astra", thinking: { default: "high", levels: ["low", "high"] } },
          ]),
      }),
    });
    onTestFinished(() => {
      session.dispose();
    });
    await flush();
    expect(session.getSnapshot().thinking?.level).toBe("high");
    session.getSnapshot().model?.select("gpt-6.3-astra");
    expect(session.getSnapshot().thinking?.level).toBe("low");
    session.getSnapshot().thinking?.select("high");
    session.getSnapshot().model?.select("gpt-6.2-sol");
    expect(session.getSnapshot().thinking?.level).toBe("high");
    session.getSnapshot().model?.select("gpt-6.3-astra");
    expect(session.getSnapshot().thinking?.level).toBe("low");
    session.send({ text: "Hello" });
    expect(create).toHaveBeenCalledWith({ model: "gpt-6.3-astra", thinking: "low" });
    await flush();
    expect(session.getSnapshot().current).toBe(DETAIL.id);
    expect(session.getSnapshot().model).toMatchObject({ id: "gpt-6.3-astra", disabled: true });
    detail.resolve(DETAIL);
  });
  it("keeps the workbook selection from Send across opening a conversation and retrying", async () => {
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const send = vi
      .fn<ChatApi["send"]>()
      .mockRejectedValueOnce(new ApiError("Offline"))
      .mockResolvedValueOnce(undefined);
    const selection = { sheetId: "assumptions", name: "Assumptions", range: "B2:D2", revision: 4 };
    let current = selection;
    const session = createChatSession({
      api: fakeChatApi({ send, watch }),
      host: { pageContext: () => ({ app: { id: "plan", title: "Plan" }, workbook: current }) },
    });
    onTestFinished(() => {
      session.dispose();
    });
    session.send({ text: "Set these to 5%" });
    current = { sheetId: "other", name: "Other", range: "F1", revision: 5 };
    await flush();
    watch.mock.lastCall?.[1].onOpen();
    await flush();
    expect(send.mock.calls[0]?.[1].page?.workbook).toEqual(selection);
    session.getSnapshot().retry?.();
    await flush();
    expect(send.mock.calls[1]?.[1].page?.workbook).toEqual(selection);
  });

  it("clears the first-send timeout once the stream opens and reuses requestId on retry", async () => {
    fakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      restoreClock();
    });
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const send = vi
      .fn<ChatApi["send"]>()
      .mockRejectedValueOnce(new ApiError("Network down"))
      .mockResolvedValueOnce(undefined);
    const session = createChatSession({ api: fakeChatApi({ send, watch }) });
    onTestFinished(() => {
      session.dispose();
    });

    session.send({ text: "First" });
    await flush();
    expect(currentClock().countTimers()).toBe(1);

    watch.mock.lastCall?.[1].onOpen();
    await flush();
    expect(send).toHaveBeenCalledOnce();
    expect(currentClock().countTimers()).toBe(0);
    expect(session.getSnapshot().view.problem).toBe("Network down");

    const firstRequestId = send.mock.calls[0]?.[1].requestId;
    session.getSnapshot().retry?.();
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[1].requestId).toBe(firstRequestId);
  });

  it("does not settle an old conversation's questions in a newly selected chat", async () => {
    const pending = Promise.withResolvers<undefined>();
    const answer = vi.fn<ChatApi["answer"]>().mockReturnValue(pending.promise);
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const session = createChatSession({ api: fakeChatApi({ answer, watch }) });
    onTestFinished(() => {
      session.dispose();
    });

    session.select(DETAIL.id);
    watch.mock.lastCall?.[1].onEvent({
      type: "questions",
      id: "q1",
      kind: "ask",
      questions: [{ header: "Time", question: "Which period?", options: [] }],
    });

    const settled = session.answer("q1", [{ question: 0 }]);
    expect(answer).toHaveBeenCalledOnce();

    session.select(OTHER.id);
    pending.resolve(undefined);
    await settled;
    expect(session.getSnapshot().view.settled).toEqual([]);
  });

  it("keeps recent history and shows a notice while reconnecting", async () => {
    const first = Promise.withResolvers<typeof DETAIL>();
    const older = { ...DETAIL, history: [{ type: "person" as const, text: "Old" }] };
    const newer = { ...DETAIL, history: [{ type: "person" as const, text: "New" }] };
    const get = vi.fn<ChatApi["get"]>().mockReturnValueOnce(first.promise).mockResolvedValue(newer);
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const session = createChatSession({ api: fakeChatApi({ get, watch }) });
    onTestFinished(() => {
      session.dispose();
    });

    session.select(DETAIL.id);
    const events: Watcher | undefined = watch.mock.lastCall?.[1];
    events?.onOpen();
    events?.onDrop(true);
    await flush();

    expect(get.mock.calls[0]?.[1]?.aborted).toBe(true);
    first.resolve(older);
    await flush();
    expect(session.getSnapshot().view.history).toEqual(newer.history);
    expect(session.getSnapshot().view.problem).toMatch(/reconnecting/i);
    await eventually(() => {
      expect(watch).toHaveBeenCalledTimes(2);
    });
    const reopening = Promise.withResolvers<typeof DETAIL>();
    get.mockReturnValueOnce(reopening.promise);
    watch.mock.lastCall?.[1].onOpen();
    expect(session.getSnapshot().view.problem).toBeUndefined();
    const pending = get.mock.lastCall?.[1];
    session.select(OTHER.id);
    expect(pending?.aborted).toBe(true);
    reopening.resolve(newer);
  });

  it("saves a speed change once and retries after a failed save", async () => {
    const pending = Promise.withResolvers<undefined>();
    const setSpeed = vi
      .fn<ChatApi["setSpeed"]>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(undefined);
    const get = vi
      .fn<ChatApi["get"]>()
      .mockResolvedValueOnce({ ...DETAIL, speed: "standard", speeds: SPEEDS })
      .mockResolvedValue({ ...DETAIL, speed: "fast", speeds: SPEEDS });
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const session = createChatSession({ api: fakeChatApi({ get, setSpeed, watch }) });
    onTestFinished(() => {
      session.dispose();
    });

    session.select(DETAIL.id);
    watch.mock.lastCall?.[1].onOpen();
    await flush();

    session.getSnapshot().speed?.cycle();
    session.getSnapshot().speed?.cycle();
    expect(setSpeed).toHaveBeenCalledExactlyOnceWith(DETAIL.id, "fast");
    expect(session.getSnapshot().speed?.disabled).toBe(true);

    pending.reject(new ApiError("Offline"));
    await flush();
    expect(session.getSnapshot().speed?.disabled).toBe(false);
    expect(session.getSnapshot().view.problem).toBe("Couldn't change the speed. Offline");

    session.getSnapshot().speed?.cycle();
    await flush();
    expect(setSpeed).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().speed?.speed).toBe("fast");

    session.getSnapshot().speed?.cycle();
    await flush();
    expect(setSpeed).toHaveBeenLastCalledWith(DETAIL.id, "ultrafast");
  });

  it("offers no speed for a conversation whose model has no choice", async () => {
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const speeds = async () => Promise.resolve(SPEEDS);
    const session = createChatSession({ api: fakeChatApi({ speeds, watch }) });
    onTestFinished(() => {
      session.dispose();
    });
    await flush();
    expect(session.getSnapshot().speed?.speeds).toEqual(SPEEDS);

    session.select(DETAIL.id);
    watch.mock.lastCall?.[1].onOpen();
    await flush();
    expect(session.getSnapshot().speed).toBeUndefined();
  });

  it("loads Thinking defaults, saves changes, drops stale reads, and surfaces failures", async () => {
    const staleRead = Promise.withResolvers<typeof DETAIL>();
    const get = vi
      .fn<ChatApi["get"]>()
      .mockResolvedValueOnce({ ...DETAIL, thinking: "high", thinkingLevels: [...LEVELS] })
      .mockReturnValueOnce(staleRead.promise)
      .mockResolvedValue({ ...DETAIL, thinking: "low", thinkingLevels: [...LEVELS] });
    const setThinking = vi
      .fn<ChatApi["setThinking"]>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ApiError("Offline", { code: "upstream" }));
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const session = createChatSession({
      api: fakeChatApi({
        thinking: async () => Promise.resolve({ default: "high", levels: [...LEVELS] }),
        get,
        setThinking,
        watch,
      }),
    });
    onTestFinished(() => {
      session.dispose();
    });

    await flush();
    expect(session.getSnapshot().thinking?.level).toBe("high");
    session.getSnapshot().thinking?.select("medium");
    expect(session.getSnapshot().thinking?.level).toBe("medium");

    session.select(DETAIL.id);
    watch.mock.lastCall?.[1].onOpen();
    await flush();
    expect(session.getSnapshot().view.thinking).toBe("high");

    // End-of-run read starts before switching thinking level to low.
    watch.mock.lastCall?.[1].onEvent({ type: "run_end" });
    session.getSnapshot().thinking?.select("low");
    await flush();
    expect(session.getSnapshot().view.thinking).toBe("low");

    staleRead.resolve({ ...DETAIL, thinking: "high", thinkingLevels: [...LEVELS] });
    await flush();
    expect(session.getSnapshot().view.thinking).toBe("low");

    session.getSnapshot().thinking?.select("off");
    await flush();
    expect(session.getSnapshot().view.problem).toBe("Couldn't change thinking level. Offline");
  });

  it("starts a conversation in the picked approval mode, then saves a change to it", async () => {
    const create = vi.fn(fakeChatApi().create);
    // What the server holds. The first save lands. The second fails, after another tab has moved
    // the conversation to Manual.
    let stored: "manual" | "auto" | "all" = "manual";
    const setApproval = vi
      .fn<ChatApi["setApproval"]>()
      .mockImplementationOnce(async (_id, mode) => {
        stored = mode;
        return Promise.resolve();
      })
      .mockImplementationOnce(async () => {
        stored = "manual";
        return Promise.reject(new ApiError("Offline", { code: "upstream" }));
      });
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const modes = ["manual", "auto", "all"] as const;
    const session = createChatSession({
      api: fakeChatApi({
        approvals: async () => Promise.resolve({ default: "auto", modes: [...modes] }),
        create,
        get: async () => Promise.resolve({ ...DETAIL, approval: stored, approvals: [...modes] }),
        setApproval,
        watch,
      }),
    });
    onTestFinished(() => {
      session.dispose();
    });

    await flush();
    expect(session.getSnapshot().approval).toMatchObject({ mode: "auto", modes });
    session.getSnapshot().approval?.select("manual");
    expect(session.getSnapshot().approval?.mode).toBe("manual");
    session.send({ text: "Hello" });
    expect(create).toHaveBeenCalledWith({ approval: "manual" });
    await flush();
    watch.mock.lastCall?.[1].onOpen();
    await flush();

    session.getSnapshot().approval?.select("all");
    expect(setApproval).toHaveBeenCalledWith(DETAIL.id, "all");
    await flush();
    expect(session.getSnapshot().approval?.mode).toBe("all");

    session.getSnapshot().approval?.select("auto");
    await flush();
    expect(session.getSnapshot().view.problem).toBe("Couldn't change the approval mode. Offline");
    // The mode in force, read again from the server, and not the one this tab last showed.
    expect(session.getSnapshot().approval?.mode).toBe("manual");

    // Opened again, the conversation shows the saved mode.
    session.select("c2");
    await flush();
    session.select(DETAIL.id);
    watch.mock.lastCall?.[1].onOpen();
    await flush();
    expect(session.getSnapshot().approval?.mode).toBe("manual");
  });

  it("offers no approval mode when the workspace has no choice", async () => {
    const session = createChatSession({ api: fakeChatApi() });
    onTestFinished(() => {
      session.dispose();
    });
    await flush();
    expect(session.getSnapshot().approval).toBeUndefined();
  });

  it("shows a routine action failure in the conversation it was started from", async () => {
    const pending = Promise.withResolvers<RoutineView>();
    const session = createChatSession({
      api: fakeChatApi({ pauseRoutine: async () => pending.promise }),
    });
    onTestFinished(() => {
      session.dispose();
    });

    session.select(DETAIL.id);
    session.getSnapshot().routines.pause("r-1");
    session.select(OTHER.id);
    pending.reject(new ApiError("Could not pause the briefing."));
    await flush();
    expect(session.getSnapshot().routines.error).toBeUndefined();

    session.select(DETAIL.id);
    expect(session.getSnapshot().routines.error).toBe("Could not pause the briefing.");
  });

  it("loads routines, runs mutations, refreshes conversation on runNow, and follows change signals", async () => {
    const active = routine();
    const paused = routine({ state: "paused", nextRunAt: null });
    const withoutGrant = routine({ state: "paused", nextRunAt: null, grants: [] });
    const listRoutines = vi.fn<ChatApi["listRoutines"]>().mockResolvedValue([active]);
    const pauseRoutine = vi.fn<ChatApi["pauseRoutine"]>().mockResolvedValue(paused);
    const resumeRoutine = vi.fn<ChatApi["resumeRoutine"]>().mockResolvedValue(active);
    const runRoutine = vi
      .fn<ChatApi["runRoutine"]>()
      .mockResolvedValue({ id: active.id, conversation: DETAIL.id, status: "started" });
    const revokeRoutineGrant = vi
      .fn<ChatApi["revokeRoutineGrant"]>()
      .mockResolvedValue(withoutGrant);
    const removeRoutine = vi.fn<ChatApi["removeRoutine"]>().mockResolvedValue(undefined);
    const get = vi.fn<ChatApi["get"]>().mockResolvedValue(DETAIL);
    const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
    const refreshConversations = vi.fn();
    let triggerRoutinesChanged: (() => void) | undefined;

    const session = createChatSession({
      api: fakeChatApi({
        listRoutines,
        pauseRoutine,
        resumeRoutine,
        runRoutine,
        revokeRoutineGrant,
        removeRoutine,
        get,
        watch,
      }),
      refreshConversations,
      host: {
        subscribeRoutinesChanged: (listener) => {
          triggerRoutinesChanged = listener;
          return () => {
            triggerRoutinesChanged = undefined;
          };
        },
      },
    });
    onTestFinished(() => {
      session.dispose();
    });

    session.select(DETAIL.id);
    await flush();
    expect(session.getSnapshot().routines.current?.id).toBe(active.id);

    session.getSnapshot().routines.runNow(active.id);
    await flush();
    expect(runRoutine).toHaveBeenCalledExactlyOnceWith(active.id);
    expect(get).toHaveBeenCalledWith(DETAIL.id, expect.any(AbortSignal));
    expect(refreshConversations).toHaveBeenCalledOnce();

    session.getSnapshot().routines.pause(active.id);
    await flush();
    expect(session.getSnapshot().routines.current?.state).toBe("paused");

    session.getSnapshot().routines.revokeGrant(active.id, GRANT.id);
    await flush();
    expect(session.getSnapshot().routines.current?.grants).toEqual([]);

    session.getSnapshot().routines.resume(active.id);
    await flush();
    expect(session.getSnapshot().routines.current?.state).toBe("active");

    const beforeSignal = listRoutines.mock.calls.length;
    triggerRoutinesChanged?.();
    await flush();
    expect(listRoutines.mock.calls.length).toBeGreaterThan(beforeSignal);

    session.getSnapshot().routines.remove(active.id);
    await flush();
    expect(removeRoutine).toHaveBeenCalledExactlyOnceWith(active.id);
    expect(session.getSnapshot().routines.current).toBeUndefined();
  });
});
