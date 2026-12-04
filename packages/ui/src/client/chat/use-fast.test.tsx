// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { EMPTY_VIEW, type ChatAction } from "./state.ts";
import { useFast } from "./use-fast.ts";

it("saves a Fast toggle once and can retry after a failed save", async () => {
  const pending = Promise.withResolvers<undefined>();
  const setFast = vi
    .fn<() => Promise<void>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(undefined);
  const api = fakeChatApi({ setFast });
  const view = { ...EMPTY_VIEW, conversation: "c1", fast: false };
  const dispatch = vi.fn<(action: ChatAction) => void>();
  const { result } = renderHook(() => useFast(api, view, dispatch));
  act(() => {
    result.current?.toggle();
    result.current?.toggle();
  });
  expect(setFast).toHaveBeenCalledExactlyOnceWith("c1", true);
  expect(result.current?.disabled).toBe(true);
  await act(async () => {
    pending.reject(new Error("Offline"));
    await Promise.resolve();
  });
  expect(result.current?.disabled).toBe(false);
  await act(async () => {
    result.current?.toggle();
    await Promise.resolve();
  });
  expect(setFast).toHaveBeenCalledTimes(2);
  expect(dispatch).toHaveBeenLastCalledWith({ type: "fast", conversation: "c1", fast: true });
});
