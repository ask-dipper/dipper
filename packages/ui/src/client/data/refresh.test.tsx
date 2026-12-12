import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { useEvery, useRefreshes } from "./refresh.ts";

let visibility: DocumentVisibilityState = "visible";
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};
const pass = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  spyOnGetter(document, "visibilityState").mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("counts once each interval while the tab shows", () => {
  const { result } = renderHook(() => useRefreshes(15_000));
  expect(result.current).toBe(0);
  pass(14_999);
  expect(result.current).toBe(0);
  pass(1);
  expect(result.current).toBe(1);
  pass(30_000);
  expect(result.current).toBe(3);
});

test("never counts without an interval", () => {
  const { result } = renderHook(() => useRefreshes(undefined));
  pass(600_000);
  expect(result.current).toBe(0);
});

test("stops while the tab is hidden, and counts at once on coming back late", () => {
  const { result } = renderHook(() => useRefreshes(15_000));
  show("hidden");
  pass(60_000);
  expect(result.current).toBe(0);
  show("visible");
  expect(result.current).toBe(1);
});

test("waits out the interval on coming back early", () => {
  const { result } = renderHook(() => useRefreshes(15_000));
  pass(15_000);
  show("hidden");
  pass(5_000);
  show("visible");
  expect(result.current).toBe(1);
});

test("runs a function each interval while the tab shows, and at once on coming back late", () => {
  const run = vi.fn();
  renderHook(() => {
    useEvery(run, 15_000);
  });
  pass(15_000);
  expect(run).toHaveBeenCalledTimes(1);
  show("hidden");
  pass(60_000);
  expect(run).toHaveBeenCalledTimes(1);
  show("visible");
  expect(run).toHaveBeenCalledTimes(2);
});
