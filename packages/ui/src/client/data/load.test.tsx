import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { ApiError } from "../api.ts";
import { reportWrote } from "./change-signal.ts";
import { useLoad } from "./load.ts";

test("treats a polling tick and a manual refresh as independent causes", async () => {
  const load = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
  const { rerender, result } = renderHook(
    ({ ticks, again }) =>
      useLoad(load, {
        again,
        poll: { ticks, busy: (value) => value },
      }),
    { initialProps: { ticks: 0, again: 1 } },
  );
  await waitFor(() => {
    expect(result.current.state).toBe("loaded");
  });
  rerender({ ticks: 1000, again: 0 });
  await waitFor(() => {
    expect(load).toHaveBeenCalledTimes(2);
  });
});

test("lets a slow poll finish across ticks and resumes on the next tick", async () => {
  const read = Promise.withResolvers<string>();
  const load = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockResolvedValueOnce("first")
    .mockReturnValueOnce(read.promise)
    .mockResolvedValue("third");
  const { rerender, result } = renderHook(
    ({ ticks }) => useLoad(load, { poll: { ticks, alsoBusy: true } }),
    { initialProps: { ticks: 0 } },
  );
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: "first" });
  });
  rerender({ ticks: 1 });
  rerender({ ticks: 2 });
  rerender({ ticks: 3 });
  expect(load).toHaveBeenCalledTimes(2);
  expect(load.mock.calls[1]?.[0].aborted).toBe(false);
  await act(async () => {
    read.resolve("slow");
    await read.promise;
  });
  expect(result.current).toEqual({ state: "loaded", value: "slow" });
  rerender({ ticks: 4 });
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: "third" });
  });
});

test("manual refresh replaces a pending poll and its stale answer is ignored", async () => {
  const old = Promise.withResolvers<string>();
  const load = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockResolvedValueOnce("first")
    .mockReturnValueOnce(old.promise)
    .mockResolvedValue("fresh");
  const { rerender, result } = renderHook(
    ({ ticks, again }) => useLoad(load, { again, poll: { ticks, idleEvery: 1 } }),
    { initialProps: { ticks: 0, again: 0 } },
  );
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: "first" });
  });
  rerender({ ticks: 1, again: 0 });
  rerender({ ticks: 2, again: 1 });
  expect(load).toHaveBeenCalledTimes(3);
  expect(load.mock.calls[1]?.[0].aborted).toBe(true);
  await act(async () => {
    old.resolve("stale");
    await old.promise;
  });
  expect(result.current).toEqual({ state: "loaded", value: "fresh" });
});

const icons = (...answers: string[]) => {
  const load = vi.fn<() => Promise<{ icon: string }>>();
  for (const icon of answers) {
    load.mockResolvedValueOnce({ icon });
  }
  return load;
};

test("loads again after the agent changes something, showing the old answer until then", async () => {
  const load = icons("chart-line", "star");
  const { result } = renderHook(() => useLoad(load));
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
  });
  act(reportWrote);
  expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: { icon: "star" } });
  });
});

test("keeps the same answer when nothing it shows changed, so nothing draws again", async () => {
  const load = icons("chart-line", "chart-line");
  const { result } = renderHook(() => useLoad(load));
  await waitFor(() => {
    expect(result.current.state).toBe("loaded");
  });
  const first = result.current;
  act(reportWrote);
  await waitFor(() => {
    expect(load).toHaveBeenCalledTimes(2);
  });
  await act(async () => Promise.resolve());
  expect(result.current).toBe(first);
});

test("drops a cached answer when a refresh reports revoked access", async () => {
  const load = icons("chart-line");
  load.mockRejectedValueOnce(new ApiError("No access", { code: "not_found" }));
  const { result } = renderHook(() => useLoad(load));
  await waitFor(() => {
    expect(result.current.state).toBe("loaded");
  });
  act(reportWrote);
  await waitFor(() => {
    expect(result.current.state).toBe("failed");
  });
});

test("keeps the old answer when reading again fails", async () => {
  const load = icons("chart-line");
  load.mockRejectedValueOnce(new ApiError("Can't reach Dipper's server."));
  const { result } = renderHook(() => useLoad(load));
  await waitFor(() => {
    expect(result.current.state).toBe("loaded");
  });
  act(reportWrote);
  await waitFor(() => {
    expect(load).toHaveBeenCalledTimes(2);
  });
  await act(async () => Promise.resolve());
  expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
});

test("leaves a load that doesn't follow writes alone", async () => {
  const load = icons("chart-line", "star");
  const { result } = renderHook(() => useLoad(load, { followWrites: false }));
  await waitFor(() => {
    expect(result.current.state).toBe("loaded");
  });
  act(reportWrote);
  await act(async () => Promise.resolve());
  expect(load).toHaveBeenCalledTimes(1);
});

test("loads again when its count changes, showing the old answer until then", async () => {
  const load = icons("chart-line", "star");
  const { result, rerender } = renderHook(({ again }) => useLoad(load, { again }), {
    initialProps: { again: 0 },
  });
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
  });
  rerender({ again: 1 });
  expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: { icon: "star" } });
  });
});

test("reads nothing while it has nothing to read, then reads once it has", async () => {
  const load = icons("chart-line");
  const { rerender, result } = renderHook(
    ({ read }: { read?: () => Promise<{ icon: string }> }) => useLoad(read, { again: 1 }),
    { initialProps: {} },
  );
  act(reportWrote);
  expect(result.current).toEqual({ state: "loading" });
  rerender({ read: load });
  await waitFor(() => {
    expect(result.current).toEqual({ state: "loaded", value: { icon: "chart-line" } });
  });
  expect(load).toHaveBeenCalledOnce();
});
