import type { App, DatasetResult } from "@dipper/core/browser";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
import type { Api, Inputs } from "../api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { useDatasets } from "./use-datasets.ts";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: { type: "date_range" },
    channel: { type: "select", options: ["online", "wholesale"] },
  },
  datasets: {
    totals: {
      measures: ["orders.count", "orders.net_revenue"],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
    },
    weekly: {
      measures: ["orders.count"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "week", dateRange: "$range" },
    },
  },
  layout: [
    {
      id: "orders",
      type: "kpi",
      at: { x: 0, y: 0, w: 4, h: 8 },
      dataset: "totals",
      field: "orders.count",
    },
    {
      id: "revenue",
      type: "kpi",
      at: { x: 4, y: 0, w: 4, h: 8 },
      dataset: "totals",
      field: "orders.net_revenue",
    },
    {
      id: "trend",
      type: "line",
      at: { x: 8, y: 0, w: 4, h: 8 },
      dataset: "weekly",
      y: ["orders.count"],
    },
  ],
};

const result: DatasetResult = {
  columns: [],
  current: { dates: null, rows: [], truncated: false },
  comparison: null,
  note: null,
};

/** Draws the page's datasets with `inputs`, and returns the datasets each run asked for. */
function renderDatasets(inputs: Inputs, answer: DatasetResult = result) {
  const runDataset = vi.fn<Api["runDataset"]>(async () => Promise.resolve(answer));
  const api = fakeApi({ runDataset });
  const hook = renderHook((props: { inputs: Inputs }) => useDatasets(app, props.inputs, api), {
    initialProps: { inputs },
  });
  const runs = (): string[] => runDataset.mock.calls.map(([, dataset]) => dataset);
  const loaded = async (): Promise<void> => {
    await waitFor(() => {
      expect([...hook.result.current.values()].map((load) => load.state)).toEqual([
        "loaded",
        "loaded",
      ]);
    });
  };
  return { ...hook, runs, loaded };
}

describe("useDatasets", () => {
  it("cancels dataset reads when the app leaves the page", () => {
    const runDataset = vi.fn<Api["runDataset"]>(
      async () => Promise.withResolvers<DatasetResult>().promise,
    );
    const api = fakeApi({ runDataset });
    const page = renderHook(() => useDatasets(app, {}, api));
    const signal = runDataset.mock.calls[0]?.[3]?.signal;
    expect(signal?.aborted).toBe(false);
    page.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("never shows a previous app's cached results or a late answer from it", async () => {
    const first = Promise.withResolvers<DatasetResult>();
    const second = { ...result, note: "Second app" };
    const runDataset = vi
      .fn<Api["runDataset"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(second);
    const api = fakeApi({ runDataset });
    const inputs = {};
    const page = renderHook(({ shown }) => useDatasets(shown, inputs, api), {
      initialProps: { shown: app },
    });
    page.rerender({ shown: { ...app, id: "another-app" } });
    await waitFor(() => {
      expect(page.result.current.get("totals")).toEqual({ state: "loaded", value: second });
    });
    await act(async () => {
      first.resolve(result);
      await first.promise;
    });
    expect(page.result.current.get("totals")).toEqual({ state: "loaded", value: second });
    const call = runDataset.mock.calls.find(
      ([id, name]) => id === "another-app" && name === "totals",
    );
    expect(call?.[2]).toEqual(inputs);
    expect(call?.[3]?.signal?.aborted).toBe(false);
  });

  it("discards successful reads when the API changes even if the app ID is the same", async () => {
    const original = fakeApi({ runDataset: vi.fn<Api["runDataset"]>().mockResolvedValue(result) });
    const replacement = fakeApi({
      runDataset: vi.fn<Api["runDataset"]>().mockResolvedValue({ ...result, note: "New API" }),
    });
    const inputs = {};
    const page = renderHook(({ api }) => useDatasets(app, inputs, api), {
      initialProps: { api: original },
    });
    await waitFor(() => {
      expect(page.result.current.get("totals")).toEqual({ state: "loaded", value: result });
    });
    page.rerender({ api: replacement });
    await waitFor(() => {
      expect(page.result.current.get("totals")).toMatchObject({ value: { note: "New API" } });
    });
  });

  it("evicts old filter combinations without evicting unchanged reads", async () => {
    const page = renderDatasets({ channel: "first" });
    await page.loaded();
    for (let index = 0; index < 65; index += 1) {
      page.rerender({ inputs: { channel: String(index) } });
      await page.loaded();
    }
    const before = page.runs().length;
    page.rerender({ inputs: { channel: "first" } });
    await page.loaded();
    expect(page.runs().slice(before)).toEqual(["totals"]);
  });

  it("counts both periods of large results and keeps the ones revisited most recently", async () => {
    const columns: DatasetResult["columns"] = Array.from({ length: 5 }, (_, i) => ({
      name: `orders.field${String(i)}`,
      title: `Field ${String(i)}`,
      type: "number",
    }));
    const row = Object.fromEntries(columns.map(({ name }) => [name, 1]));
    const rows = Array.from({ length: 10_000 }, () => row);
    const current = { dates: null, rows, truncated: false };
    const page = renderDatasets(
      { channel: "a" },
      {
        ...result,
        columns,
        current,
        comparison: { ...current, dates: { match: "in", periods: [] }, compare: "previous_period" },
      },
    );
    await page.loaded();
    const visit = async (channel: string) => {
      page.rerender({ inputs: { channel } });
      await page.loaded();
    };
    // At 100,000 cells each, two old selections fit alongside the visible reads.
    await visit("b");
    await visit("c");
    await visit("a");
    expect(page.runs()).toEqual(["totals", "weekly", "totals", "totals"]);
    await visit("d");
    await visit("a");
    expect(page.runs()).toHaveLength(5);
    await visit("b");
    expect(page.runs().slice(4)).toEqual(["totals", "totals"]);
  });

  it("lets long text in either period fill the cache even with very few rows", async () => {
    const rows = [{ description: "x".repeat(600_000) }];
    const current = { dates: null, rows, truncated: false };
    const page = renderDatasets(
      { channel: "a" },
      {
        ...result,
        columns: [{ name: "description", title: "Description", type: "string" }],
        current,
        comparison: { ...current, dates: { match: "in", periods: [] }, compare: "previous_period" },
      },
    );
    await page.loaded();
    for (const channel of ["b", "c", "b"]) {
      page.rerender({ inputs: { channel } });
      await page.loaded();
    }
    // One recent selection fits. The unfiltered "weekly" stays on the page throughout.
    expect(page.runs()).toEqual(["totals", "weekly", "totals", "totals"]);
    page.rerender({ inputs: { channel: "a" } });
    await page.loaded();
    expect(page.runs()).toHaveLength(5);
  });

  it("retries a failed filter combination when revisited, without reloading successes", async () => {
    const runDataset = vi
      .fn<Api["runDataset"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(result);
    const api = fakeApi({ runDataset });
    const page = renderHook(({ inputs }: { inputs: Inputs }) => useDatasets(app, inputs, api), {
      initialProps: { inputs: { channel: "online" } },
    });
    await waitFor(() => {
      expect(page.result.current.get("totals")?.state).toBe("failed");
    });
    page.rerender({ inputs: { channel: "wholesale" } });
    await waitFor(() => {
      expect(page.result.current.get("totals")?.state).toBe("loaded");
    });
    page.rerender({ inputs: { channel: "online" } });
    await waitFor(() => {
      expect(page.result.current.get("totals")?.state).toBe("loaded");
    });
    page.rerender({ inputs: { channel: "wholesale" } });
    expect(runDataset.mock.calls.map(([, name]) => name)).toEqual([
      "totals",
      "weekly",
      "totals",
      "totals",
    ]);
  });

  it("deduplicates explicit retries and does not retry again after another failure", async () => {
    const pending = Promise.withResolvers<DatasetResult>();
    const runDataset = vi
      .fn<Api["runDataset"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(result)
      .mockReturnValueOnce(pending.promise);
    const api = fakeApi({ runDataset });
    const page = renderHook(() => useDatasets(app, {}, api));
    await waitFor(() => {
      expect(page.result.current.get("totals")?.state).toBe("failed");
    });
    const failure = page.result.current.get("totals");
    if (failure?.state !== "failed") {
      throw new Error("Expected failure");
    }
    expect(failure.retry).toBeTypeOf("function");
    act(() => {
      failure.retry?.();
      failure.retry?.();
    });
    expect(page.result.current.get("totals")?.state).toBe("loading");
    await act(async () => {
      pending.reject(new Error("still offline"));
      expect((await rejectionOf(pending.promise)).message).toMatch("still offline");
    });
    expect(page.result.current.get("totals")?.state).toBe("failed");
    expect(runDataset).toHaveBeenCalledTimes(3);
  });

  it("cancels obsolete input reads and ignores a late response", async () => {
    const online = Promise.withResolvers<DatasetResult>();
    const weekly = Promise.withResolvers<DatasetResult>();
    const wholesale = Promise.withResolvers<DatasetResult>();
    const runDataset = vi
      .fn<Api["runDataset"]>()
      .mockReturnValueOnce(online.promise)
      .mockReturnValueOnce(weekly.promise)
      .mockReturnValueOnce(wholesale.promise)
      .mockResolvedValue(result);
    const api = fakeApi({ runDataset });
    const page = renderHook(({ inputs }: { inputs: Inputs }) => useDatasets(app, inputs, api), {
      initialProps: { inputs: { channel: "online" } },
    });
    page.rerender({ inputs: { channel: "wholesale" } });
    expect(runDataset.mock.calls[0]?.[3]?.signal?.aborted).toBe(true);
    expect(runDataset.mock.calls[1]?.[3]?.signal?.aborted).toBe(false);
    page.rerender({ inputs: { channel: "online" } });
    expect(runDataset.mock.calls[2]?.[3]?.signal?.aborted).toBe(true);
    await act(async () => {
      online.resolve({ ...result, note: "Obsolete online result" });
      wholesale.resolve({ ...result, note: "Obsolete wholesale result" });
      weekly.resolve(result);
      await Promise.all([online.promise, wholesale.promise, weekly.promise]);
    });
    expect(page.result.current.get("totals")).toEqual({ state: "loaded", value: result });
    expect(page.result.current.get("weekly")).toEqual({ state: "loaded", value: result });
    expect(runDataset.mock.calls.map(([, name]) => name)).toEqual([
      "totals",
      "weekly",
      "totals",
      "totals",
    ]);
  });

  it("refreshes a draft when only a shared default or mapped field changes", async () => {
    const runDataset = vi.fn<Api["runDataset"]>(async () => Promise.resolve(result));
    const api = fakeApi({ runDataset });
    const page = renderHook(({ shown }: { shown: App }) => useDatasets(shown, {}, api), {
      initialProps: { shown: app },
    });
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalledTimes(2);
    });
    const updated: App = {
      ...app,
      inputs: {
        ...app.inputs,
        channel: { type: "select", options: ["online", "wholesale"], default: "online" },
      },
    };
    page.rerender({ shown: updated });
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalledTimes(3);
    });
    page.rerender({
      shown: {
        ...updated,
        datasets: {
          ...updated.datasets,
          totals: {
            measures: ["orders.count"],
            filters: [{ member: "orders.market", operator: "equals", values: ["$channel"] }],
          },
        },
      },
    });
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalledTimes(4);
    });
  });
  it("runs each shared dataset once and reloads it when the default range is cleared", async () => {
    const page = renderDatasets({});
    await page.loaded();
    expect(page.runs()).toEqual(["totals", "weekly"]);
    page.rerender({ inputs: { range: null } });
    await page.loaded();
    expect(page.runs()).toEqual(["totals", "weekly", "totals", "weekly"]);
  });
});
