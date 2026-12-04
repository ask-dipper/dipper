// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError } from "../api.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { EMPTY_VIEW, type ChatView } from "./state.ts";
import { useThinking } from "./use-thinking.ts";

const LEVELS = ["off", "low", "medium", "high"] as const;

it("shows the model's default before a conversation starts and updates locally", async () => {
  const api = fakeChatApi({
    thinking: async () => Promise.resolve({ default: "high", levels: [...LEVELS] }),
  });
  const dispatch = vi.fn();
  const { result } = renderHook(() => useThinking(api, EMPTY_VIEW, dispatch));
  await waitFor(() => {
    expect(result.current?.level).toBe("high");
  });
  expect(result.current?.levels).toEqual(LEVELS);
  act(() => {
    result.current?.select("medium");
  });
  expect(dispatch).toHaveBeenCalledWith({
    type: "thinking",
    conversation: undefined,
    thinking: "medium",
  });
});

it("patches an open conversation and ignores another click while saving", async () => {
  const first = Promise.withResolvers<undefined>();
  const setThinking = vi
    .fn()
    .mockImplementationOnce(async () => first.promise)
    .mockResolvedValueOnce(undefined);
  const api = fakeChatApi({ setThinking });
  const dispatch = vi.fn();
  const view: ChatView = {
    ...EMPTY_VIEW,
    conversation: "c1",
    thinking: "high",
    thinkingLevels: [...LEVELS],
  };
  const { result } = renderHook(() => useThinking(api, view, dispatch));
  act(() => {
    result.current?.select("low");
    result.current?.select("off");
  });
  expect(setThinking).toHaveBeenCalledExactlyOnceWith("c1", "low");
  expect(result.current?.disabled).toBe(true);
  await act(async () => {
    first.resolve(undefined);
    await Promise.resolve();
  });
  expect(dispatch).toHaveBeenCalledWith({
    type: "thinking",
    conversation: "c1",
    thinking: "low",
  });
  expect(result.current?.disabled).toBe(false);
});

it("notifies onSaved on success and keeps runs going when saving fails", async () => {
  const setThinking = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new ApiError("Offline", { code: "upstream" }));
  const api = fakeChatApi({ setThinking });
  const dispatch = vi.fn();
  const onSaved = vi.fn();
  const view: ChatView = {
    ...EMPTY_VIEW,
    conversation: "c1",
    thinking: "high",
    thinkingLevels: [...LEVELS],
  };
  const { result } = renderHook(() => useThinking(api, view, dispatch, onSaved));
  await act(async () => {
    result.current?.select("medium");
    await Promise.resolve();
  });
  expect(onSaved).toHaveBeenCalledExactlyOnceWith("c1");
  await act(async () => {
    result.current?.select("low");
    await Promise.resolve();
  });
  expect(dispatch).toHaveBeenLastCalledWith({
    type: "failed",
    conversation: "c1",
    message: "Couldn't change thinking level. Offline",
    operation: "setting",
  });
});
