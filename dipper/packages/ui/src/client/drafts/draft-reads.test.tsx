// A draft that reads open Cube drafts never shares rows with the published app, either way.
import type { App, DraftView } from "@dipper/core/browser";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import type { AppApi } from "../api.ts";
import { useDatasets } from "../data/use-datasets.ts";
import { cubeDraftsKey, draftReads } from "./draft-reads.ts";

const APP: App = {
  id: "check",
  title: "Check",
  owner: "omar@acme.com",
  datasets: { points: { measures: ["orders.count"] } },
  layout: [
    {
      id: "count",
      type: "kpi",
      title: "Orders",
      dataset: "points",
      field: "orders.count",
      at: { x: 0, y: 0, w: 4, h: 6 },
    },
  ],
};
const INPUTS = {};

const keyAt = (version: number): string => {
  const cubeDrafts: DraftView["cubeDrafts"] = {
    drafts: [{ kind: "cube.edit", name: "orders", version }],
    warnings: [],
  };
  return cubeDraftsKey({ cubeDrafts });
};

it("reads again from live to a cube draft, to its next version, and back to live", async () => {
  const runDataset = vi.fn<AppApi["runDataset"]>(async () => new Promise(() => undefined));
  const live: AppApi = { runDataset, options: async () => new Promise(() => undefined) };
  const { rerender } = renderHook(({ api }) => useDatasets(APP, INPUTS, api), {
    initialProps: { api: live },
  });
  const drafts = [1, 2].map((version) => draftReads(live, { cubeDrafts: keyAt(version) }));
  for (const [index, api] of [...drafts, live].entries()) {
    rerender({ api });
    await waitFor(() => {
      expect(runDataset).toHaveBeenCalledTimes(index + 2);
    });
  }
  expect(runDataset.mock.calls.map(([, , , options]) => options?.draft)).toEqual([
    undefined,
    true,
    true,
    undefined,
  ]);
});

it("keeps the loaded rows when a draft reads no cube drafts", () => {
  const runDataset = vi.fn<AppApi["runDataset"]>(async () => new Promise(() => undefined));
  const live: AppApi = { runDataset, options: async () => new Promise(() => undefined) };
  const { rerender } = renderHook(({ api }) => useDatasets(APP, INPUTS, api), {
    initialProps: { api: live },
  });
  rerender({ api: draftReads(live, { cubeDrafts: cubeDraftsKey(undefined) }) });
  expect(runDataset).toHaveBeenCalledTimes(1);
});

it("uses only published cubes for every data read when checking a publish", async () => {
  const live: AppApi = {
    runDataset: vi.fn(async () => new Promise<never>(() => undefined)),
    options: vi.fn(async () => Promise.resolve({ options: [] })),
    filters: vi.fn(async () => Promise.resolve({ inputs: {}, targets: [], cubes: [] })),
    summary: vi.fn(async () => Promise.resolve({ text: null, updatedAt: null })),
    listSplitDimensions: vi.fn(async () => Promise.resolve({ dimensions: [] })),
  };
  const preview = draftReads(live, { publishedCubes: true });
  const read = { draft: true, publishedCubes: true };
  const summary = { app: "check", component: "brief", inputs: INPUTS, cachedOnly: true };
  void preview.runDataset("check", "points", INPUTS);
  await preview.options("check", "channel");
  await preview.filters?.("check");
  await preview.summary?.(summary);
  await preview.listSplitDimensions?.("check", "points");
  expect(live.runDataset).toHaveBeenCalledWith("check", "points", INPUTS, read);
  expect(live.options).toHaveBeenCalledWith("check", "channel", read);
  expect(live.filters).toHaveBeenCalledWith("check", read);
  expect(live.summary).toHaveBeenCalledWith({ ...summary, ...read }, undefined);
  expect(live.listSplitDimensions).toHaveBeenCalledWith("check", "points", read);
});
