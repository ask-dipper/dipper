import { afterEach, expect, test, vi } from "bun:test";
import type { Watcher } from "./chat-api.ts";
import { watchWithRetry } from "./stream-watch.ts";

afterEach(() => {
  vi.useRealTimers();
});

test("backs off terminal reconnects and cancels a pending retry on stop", () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const open = vi.fn<(watcher: Watcher) => () => void>().mockReturnValue(close);
  const stream = watchWithRetry(open, { onDrop: vi.fn(), onOpen: vi.fn(), onEvent: vi.fn() });
  open.mock.lastCall?.[0].onDrop(false);
  vi.advanceTimersByTime(500);
  expect(open).toHaveBeenCalledTimes(1);
  open.mock.lastCall?.[0].onDrop(true);
  vi.advanceTimersByTime(499);
  expect(open).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(open).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
  open.mock.lastCall?.[0].onDrop(true);
  vi.advanceTimersByTime(500);
  expect(open).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(500);
  expect(open).toHaveBeenCalledTimes(3);
  open.mock.lastCall?.[0].onDrop(true);
  stream.stop();
  vi.advanceTimersByTime(8_000);
  expect(open).toHaveBeenCalledTimes(3);
});
