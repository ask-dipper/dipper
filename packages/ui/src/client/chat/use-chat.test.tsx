import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../scripts/test/clock.ts";
import { openAppStore } from "../data/open-app.ts";
import type { ChatApi, Watcher } from "./chat-api.ts";
import { useConversationFeedback } from "./feedback-tools.ts";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { useConversations } from "./use-conversations.ts";
import { useChat } from "./use-chat.ts";

const OTHER = { ...DETAIL, id: "c2" };

it("does not create two conversations for two sends before the view updates", async () => {
  const pending = Promise.withResolvers<typeof DETAIL>();
  const create = vi.fn<ChatApi["create"]>().mockReturnValue(pending.promise);
  const api = fakeChatApi({ create });
  const store = openAppStore();
  const { result, unmount } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.send({ text: "First" });
    result.current.send({ text: "Second" });
  });
  expect(create).toHaveBeenCalledOnce();
  unmount();
  pending.resolve(DETAIL);
  await pending.promise;
});

it("clears the first-send timeout when the stream opens", async () => {
  fakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    restoreClock();
  });
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const send = vi.fn<ChatApi["send"]>().mockResolvedValue(undefined);
  const api = fakeChatApi({ send, watch });
  const store = openAppStore();
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  await act(async () => {
    result.current.send({ text: "First" });
    await Promise.resolve();
  });
  expect(currentClock().countTimers()).toBe(1);
  await act(async () => {
    watch.mock.lastCall?.[1].onOpen();
    await Promise.resolve();
  });
  expect(send).toHaveBeenCalledOnce();
  expect(currentClock().countTimers()).toBe(0);
});

it("does not settle an old conversation's questions in the newly selected chat", async () => {
  const pending = Promise.withResolvers<undefined>();
  const answer = vi.fn<ChatApi["answer"]>().mockReturnValue(pending.promise);
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const api = fakeChatApi({ answer, watch });
  const store = openAppStore();
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  act(() => {
    watch.mock.lastCall?.[1].onEvent({
      type: "questions",
      id: "q1",
      kind: "ask",
      questions: [{ header: "Time", question: "Which period?", options: [] }],
    });
  });
  const settled = result.current.answer("q1", [{ question: 0 }]);
  expect(answer).toHaveBeenCalledOnce();
  act(() => {
    result.current.select(OTHER.id);
  });
  await act(async () => {
    pending.resolve(undefined);
    await settled;
  });
  expect(result.current.view.settled).toEqual([]);
});

it("keeps the newest history across a terminal stream drop", async () => {
  const first = Promise.withResolvers<typeof DETAIL>();
  const older = { ...DETAIL, history: [{ type: "person" as const, text: "Old" }] };
  const newer = { ...DETAIL, history: [{ type: "person" as const, text: "New" }] };
  const get = vi.fn<ChatApi["get"]>().mockReturnValueOnce(first.promise).mockResolvedValue(newer);
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const store = openAppStore();
  const api = fakeChatApi({ get, watch });
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  await act(async () => {
    const events: Watcher | undefined = watch.mock.lastCall?.[1];
    events?.onOpen();
    events?.onDrop(true);
    await Promise.resolve();
  });
  await act(async () => {
    first.resolve(older);
    await first.promise;
  });
  expect(result.current.view.history).toEqual(newer.history);
  expect(result.current.view.problem).toMatch(/reconnecting/i);
});

it("ignores an older list response even if it finishes last", async () => {
  const first = Promise.withResolvers<(typeof DETAIL)[]>();
  const list = vi
    .fn<ChatApi["list"]>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue([OTHER]);
  const store = openAppStore();
  const api = fakeChatApi({ list });
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.refresh();
  });
  await waitFor(() => {
    expect(result.current.conversations).toEqual([OTHER]);
  });
  await act(async () => {
    first.resolve([DETAIL]);
    await first.promise;
  });
  expect(result.current.conversations).toEqual([OTHER]);
});

it("keeps the newly selected chat's ratings when an older chat's rating finishes", async () => {
  const pending = Promise.withResolvers<undefined>();
  const rate = vi.fn<ChatApi["rate"]>().mockReturnValue(pending.promise);
  const ratings = vi
    .fn<ChatApi["ratings"]>()
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ answer: 0, rating: "up" }]);
  const api = fakeChatApi({ rate, ratings });
  const { result, rerender } = renderHook(({ id }) => useConversationFeedback(api, id), {
    initialProps: { id: DETAIL.id },
  });
  const oldRate = result.current.rate?.(0, "down", "");
  expect(rate).toHaveBeenCalledOnce();
  rerender({ id: OTHER.id });
  await waitFor(() => {
    expect(result.current.ratings.get(0)).toBe("up");
  });
  await act(async () => {
    pending.resolve(undefined);
    await oldRate;
  });
  expect(result.current.ratings.get(0)).toBe("up");
});

it("keeps actions stable while a reply grows and stops the selected conversation", () => {
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const abort = vi.fn<ChatApi["abort"]>().mockResolvedValue(undefined);
  const api = fakeChatApi({ watch, abort });
  const store = openAppStore();
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  const events = watch.mock.lastCall?.[1];
  act(() => events?.onEvent({ type: "run_start" }));
  const before = result.current;
  for (const delta of ["Hello", " there"]) {
    act(() => events?.onEvent({ type: "text", delta }));
    for (const action of [
      "send",
      "answer",
      "stop",
      "withdraw",
      "retry",
      "select",
      "startNew",
      "remove",
      "refresh",
    ] as const) {
      expect(result.current[action]).toBe(before[action]);
    }
  }
  expect(result.current.view.live).toContainEqual({ kind: "text", text: "Hello there" });
  act(() => {
    result.current.select(OTHER.id);
  });
  act(() => {
    result.current.stop();
  });
  expect(abort).toHaveBeenCalledExactlyOnceWith(OTHER.id);
});

it("drops an older history read after saving a new thinking level", async () => {
  const levels = ["off", "low", "medium", "high"] as const;
  const staleRead = Promise.withResolvers<typeof DETAIL>();
  const get = vi
    .fn<ChatApi["get"]>()
    .mockResolvedValueOnce({ ...DETAIL, thinking: "high", thinkingLevels: [...levels] })
    .mockReturnValueOnce(staleRead.promise)
    .mockResolvedValueOnce({ ...DETAIL, thinking: "low", thinkingLevels: [...levels] });
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const setThinking = vi.fn<ChatApi["setThinking"]>().mockResolvedValue(undefined);
  const api = fakeChatApi({ get, watch, setThinking });
  const store = openAppStore();
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  await act(async () => {
    watch.mock.lastCall?.[1].onOpen();
    await Promise.resolve();
  });
  expect(result.current.view.thinking).toBe("high");
  // An end-of-run read starts before the user changes thinking to low.
  act(() => {
    watch.mock.lastCall?.[1].onEvent({ type: "run_end" });
  });
  await act(async () => {
    result.current.thinking?.select("low");
    await Promise.resolve();
  });
  expect(result.current.view.thinking).toBe("low");
  await act(async () => {
    staleRead.resolve({ ...DETAIL, thinking: "high", thinkingLevels: [...levels] });
    await staleRead.promise;
  });
  expect(result.current.view.thinking).toBe("low");
});

it("refreshes conversations and switches selection when open_conversation arrives", () => {
  const list = vi.fn<ChatApi["list"]>().mockResolvedValue([]);
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const api = fakeChatApi({ list, watch });
  const store = openAppStore();
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  list.mockClear();
  act(() => {
    watch.mock.lastCall?.[1].onEvent({ type: "open_conversation", conversation: OTHER.id });
  });
  expect(list).toHaveBeenCalledOnce();
  expect(result.current.current).toBe(OTHER.id);
});
