import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { openAppStore } from "../data/open-app.ts";
import type { ChatApi } from "./chat-api.ts";
import { useConversationFeedback } from "./feedback-tools.ts";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { useConversations } from "./use-conversations.ts";
import { useChat } from "./use-chat.ts";

const OTHER = { ...DETAIL, id: "c2" };

it("creates just one conversation on concurrent sends and removes it if the chat closes first", async () => {
  const pending = Promise.withResolvers<typeof DETAIL>();
  const create = vi.fn<ChatApi["create"]>().mockReturnValue(pending.promise);
  const remove = vi.fn<ChatApi["remove"]>().mockResolvedValue(undefined);
  const api = fakeChatApi({ create, remove });
  const store = openAppStore();
  const { result, unmount } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.send({ text: "First" });
    result.current.send({ text: "Second" });
  });
  expect(create).toHaveBeenCalledOnce();
  expect(result.current.view.starting).toBe(true);
  unmount();
  pending.resolve(DETAIL);
  await waitFor(() => {
    expect(remove).toHaveBeenCalledExactlyOnceWith(DETAIL.id);
  });
});

it("opens the requested chat and keeps the refreshed list when the initial read finishes last", async () => {
  const first = Promise.withResolvers<(typeof DETAIL)[]>();
  const list = vi
    .fn<ChatApi["list"]>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue([OTHER]);
  const store = openAppStore();
  const watch = vi.fn<ChatApi["watch"]>(() => () => undefined);
  const api = fakeChatApi({ list, watch });
  const { result } = renderHook(() => useChat(api, store, useConversations(api)).chat);
  act(() => {
    result.current.select(DETAIL.id);
  });
  act(() => {
    watch.mock.lastCall?.[1].onEvent({ type: "open_conversation", conversation: OTHER.id });
  });
  expect(result.current.current).toBe(OTHER.id);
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

it("streams a reply without reconnecting and stops only the newly selected conversation", () => {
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
  for (const delta of ["Hello", " there"]) {
    act(() => events?.onEvent({ type: "text", delta }));
  }
  expect(watch).toHaveBeenCalledOnce();
  expect(result.current.view.live).toContainEqual({ kind: "text", text: "Hello there" });
  act(() => {
    result.current.select(OTHER.id);
  });
  act(() => {
    result.current.stop();
  });
  expect(abort).toHaveBeenCalledExactlyOnceWith(OTHER.id);
});
