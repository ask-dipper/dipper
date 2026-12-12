import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { KpiSingle } from "./kpi-single.tsx";
import { AsOfTime } from "./as-of-time.tsx";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("refreshes elapsed time only while visible and catches both labels up after midnight", () => {
  const at = "2026-01-02T07:58:00Z",
    timezone = "America/Los_Angeles";
  vi.useFakeTimers({ now: new Date(at) });
  const visibility = spyOnGetter(document, "visibilityState").mockReturnValue("visible");
  render(
    <>
      <KpiSingle column={{ name: "last", title: "Last", type: "time" }} cell={at} ago={timezone} />
      <AsOfTime asOf={at} timezone={timezone} />
    </>,
  );
  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(screen.getByText("1 minute ago")).toBeDefined();
  expect(screen.getByText("11:58 PM")).toBeDefined();
  visibility.mockReturnValue("hidden");
  act(() => {
    vi.advanceTimersByTime(120_000);
  });
  expect(screen.getByText("1 minute ago")).toBeDefined();
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(screen.getByText("3 minutes ago")).toBeDefined();
  expect(screen.getByText("Jan 1, 11:58 PM").getAttribute("datetime")).toBe(at);
});
