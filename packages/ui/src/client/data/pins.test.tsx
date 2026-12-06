// @vitest-environment happy-dom
import type { PinnedApp, RecentApp } from "@dipper/core/browser";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { failing, fakeApi } from "../../../test/client/fake-api.ts";
import { reportWrote } from "./change-signal.ts";
import { pinIds, usePins } from "./pins.ts";

const pin = (id: string): PinnedApp => ({ id, pinnedAt: "2026-11-01T12:00:00.000Z" });
const opened = (id: string): RecentApp => ({ id, openedAt: "2026-11-09T12:00:00.000Z" });

test("loads the pins and the recent apps once for everything that shows them", async () => {
  const listPins = vi.fn(async () => Promise.resolve([pin("margin")]));
  const recentApps = vi.fn(async () => Promise.resolve([opened("returns")]));
  const api = fakeApi({ listPins, recentApps });
  const first = renderHook(() => usePins(api));
  const second = renderHook(() => usePins(api));
  await waitFor(() => {
    expect(second.result.current.recent.state).toBe("loaded");
  });
  expect(pinIds(first.result.current)).toEqual({ pinned: ["margin"], recent: ["returns"] });
  expect(listPins).toHaveBeenCalledTimes(1);
  expect(recentApps).toHaveBeenCalledTimes(1);
});

test("refresh loads both again, and keeps showing the old lists until then", async () => {
  const listPins = vi
    .fn<() => Promise<PinnedApp[]>>()
    .mockResolvedValueOnce([pin("margin")])
    .mockResolvedValueOnce([pin("margin"), pin("returns")]);
  const api = fakeApi({ listPins, recentApps: async () => Promise.resolve([]) });
  const { result } = renderHook(() => usePins(api));
  await waitFor(() => {
    expect(result.current.pinned.state).toBe("loaded");
  });
  act(() => {
    result.current.refresh();
  });
  expect(result.current.pinned.state).toBe("loaded");
  await waitFor(() => {
    expect(pinIds(result.current).pinned).toEqual(["margin", "returns"]);
  });
});

test("unpin keeps the pins pin.remove returns, for every reader", async () => {
  const unpinApp = vi.fn(async () => Promise.resolve([pin("returns")]));
  const api = fakeApi({
    listPins: async () => Promise.resolve([pin("margin"), pin("returns")]),
    recentApps: async () => Promise.resolve([]),
    unpinApp,
  });
  const home = renderHook(() => usePins(api));
  const search = renderHook(() => usePins(api));
  await waitFor(() => {
    expect(home.result.current.pinned.state).toBe("loaded");
  });
  await act(async () => home.result.current.unpin("margin"));
  expect(unpinApp).toHaveBeenCalledWith("margin");
  expect(pinIds(search.result.current).pinned).toEqual(["returns"]);
});

test("a failure leaves its list empty and says why", async () => {
  const message = "Pins are kept in the stack's database, and this Dipper has none set.";
  const api = fakeApi({
    listPins: failing(message, "not_set_up"),
    recentApps: failing(message, "not_set_up"),
  });
  const { result } = renderHook(() => usePins(api));
  await waitFor(() => {
    expect(result.current.recent.state).toBe("failed");
  });
  expect(result.current.pinned).toEqual({ state: "failed", message, code: "not_set_up" });
  expect(pinIds(result.current)).toEqual({ pinned: [], recent: [] });
});

test("loads both again after the agent changes something", async () => {
  const listPins = vi
    .fn<() => Promise<PinnedApp[]>>()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([pin("margin")]);
  const api = fakeApi({ listPins, recentApps: async () => Promise.resolve([]) });
  const { result } = renderHook(() => usePins(api));
  await waitFor(() => {
    expect(result.current.pinned.state).toBe("loaded");
  });
  act(reportWrote);
  await waitFor(() => {
    expect(pinIds(result.current).pinned).toEqual(["margin"]);
  });
});

test("replays a refresh requested during the initial read, once for all readers", async () => {
  const initial = Promise.withResolvers<PinnedApp[]>();
  const listPins = vi
    .fn<() => Promise<PinnedApp[]>>()
    .mockReturnValueOnce(initial.promise)
    .mockResolvedValue([pin("new")]);
  const recentApps = vi
    .fn<() => Promise<RecentApp[]>>()
    .mockResolvedValueOnce([opened("old")])
    .mockResolvedValue([opened("new")]);
  const api = fakeApi({ listPins, recentApps });
  const home = renderHook(() => usePins(api));
  const search = renderHook(() => usePins(api));
  act(reportWrote);
  act(() => {
    home.result.current.refresh();
    search.result.current.refresh();
  });
  expect(listPins).toHaveBeenCalledTimes(1);
  await act(async () => {
    initial.resolve([pin("old")]);
    await initial.promise;
  });
  expect(pinIds(search.result.current)).toEqual({ pinned: ["new"], recent: ["new"] });
  expect(listPins).toHaveBeenCalledTimes(2);
  expect(recentApps).toHaveBeenCalledTimes(2);
});
