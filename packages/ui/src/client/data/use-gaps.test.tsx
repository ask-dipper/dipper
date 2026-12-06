// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppApi } from "../api.ts";
import { reportWrote } from "./change-signal.ts";
import { useGaps } from "./use-gaps.ts";

const at = { x: 0, y: 0, w: 4, h: 8 };

const apiWith = (listGaps: NonNullable<AppApi["listGaps"]>): AppApi => ({
  runDataset: vi.fn(),
  options: vi.fn(),
  listGaps,
});

describe("a sketch's gaps", () => {
  it("are asked for once, for the placeholders that want members", async () => {
    const app: App = {
      id: "weekly-sales",
      title: "Weekly sales",
      sketch: true,
      layout: [
        { id: "ret", type: "kpi", at, placeholder: { wants: ["returns.rate"] } },
        { id: "idea", type: "kpi", at: { ...at, x: 4 }, placeholder: {} },
      ],
    };
    const listGaps = vi.fn(async () => Promise.resolve({ ret: ["returns.rate"] }));
    const { result } = renderHook(() => useGaps(app, apiWith(listGaps)));
    await waitFor(() => {
      expect(result.current).toEqual({ ret: ["returns.rate"] });
    });
    expect(listGaps).toHaveBeenCalledExactlyOnceWith("weekly-sales", ["ret"]);
  });

  it("are not asked for on an app whose placeholders want nothing", () => {
    const app: App = {
      id: "a",
      title: "A",
      layout: [{ id: "k", type: "kpi", at, placeholder: {} }],
    };
    const listGaps = vi.fn(async () => Promise.resolve({}));
    const { result } = renderHook(() => useGaps(app, apiWith(listGaps)));
    expect(result.current).toBeUndefined();
    expect(listGaps).not.toHaveBeenCalled();
  });

  it("leave the status unknown after an error and retry on the next write", async () => {
    const app: App = {
      id: "a",
      title: "A",
      layout: [{ id: "k", type: "kpi", at, placeholder: { wants: ["x.y"] } }],
    };
    const check = Promise.withResolvers<Record<string, string[]>>();
    const listGaps = vi
      .fn<NonNullable<AppApi["listGaps"]>>()
      .mockReturnValueOnce(check.promise)
      .mockResolvedValue({ k: ["x.y"] });
    const { result } = renderHook(() => useGaps(app, apiWith(listGaps)));
    await act(async () => {
      check.reject(new Error("Cube is down"));
      await check.promise.catch(() => undefined);
    });
    expect(result.current).toBeUndefined();
    act(reportWrote);
    await waitFor(() => {
      expect(result.current).toEqual({ k: ["x.y"] });
    });
    expect(listGaps).toHaveBeenCalledTimes(2);
  });
});
