// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useInputs } from "./use-inputs.ts";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    range: { type: "date_range", default: { operator: "in_last", count: 8, unit: "week" } },
    channel: { type: "select", options: ["online", "wholesale"] },
    target: { type: "number" },
  },
  layout: [],
};

describe("useInputs", () => {
  it("puts a change in the URL, where a cleared input is empty", () => {
    window.history.replaceState(null, "", "/apps/sales?channel=online");
    const { result } = renderHook(() => useInputs(app));
    act(() => {
      result.current[1]("range", null);
    });
    expect(window.location.search).toBe("?range=&channel=online");
    expect(result.current[0]).toStrictEqual({ channel: "online", range: null });
  });

  it("sets several inputs as one step, as the agent's view changes do", () => {
    window.history.replaceState(null, "", "/apps/sales?channel=online");
    const { result } = renderHook(() => useInputs(app));
    const steps = window.history.length;
    act(() => {
      result.current[2]({ channel: "wholesale", target: 5, unknown: 1 });
    });
    expect(window.history.length).toBe(steps + 1);
    expect(result.current[0]).toStrictEqual({ channel: "wholesale", target: 5 });
  });

  it("given report, keeps values out of the URL and reports each change instead", () => {
    window.history.replaceState(null, "", "/apps/sales?channel=online");
    const report = vi.fn();
    const { result } = renderHook(() => useInputs(app, report));
    expect(result.current[0]).toStrictEqual({});
    act(() => {
      result.current[1]("target", 12);
    });
    expect(window.location.search).toBe("?channel=online");
    expect(result.current[0]).toStrictEqual({ target: 12 });
    expect(report).toHaveBeenCalledWith({ target: 12 });
  });
});
