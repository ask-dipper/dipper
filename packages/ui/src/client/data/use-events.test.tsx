// An app page asks for its charts' events once, for the days its charts over time show.
import type { App, DatasetResult } from "@dipper/core/browser";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { fakeTimers, restoreClock, currentClock } from "../../../../../scripts/test/clock.ts";
import type { DatasetAnswer, EventRange } from "../api.ts";
import { fakeApi, THEME, CALENDAR } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import {
  BY_CHANNEL,
  CHANNEL,
  REVENUE,
  REVENUE_WEEKLY,
  SAMPLE_EVENTS,
} from "../../../stories/sample.ts";
import { LOADING, type Load } from "./load.ts";
import { reportEventsChanged } from "./change-signal.ts";
import { useEvents } from "./use-events.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";

// happy-dom measures nothing, so each chart is given a size and counts as drawn once it has an
// SVG, and motion finishes its animations at once, so none is cut off when a test unmounts.
beforeEach(() => {
  sizeCharts();
  Object.defineProperty(SVGElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 400,
  });
  const skipped = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  onTestFinished(() => {
    MotionGlobalConfig.skipAnimations = skipped ?? false;
    Reflect.deleteProperty(SVGElement.prototype, "clientWidth");
  });
});

const WEEK = REVENUE_WEEKLY.columns[0]?.name ?? "";

const WEEKLY: DatasetResult = { ...REVENUE_WEEKLY, comparison: null };
/** The eight weeks before WEEKLY's. */
const EARLIER: DatasetResult = {
  ...WEEKLY,
  current: {
    ...WEEKLY.current,
    dates: { match: "in", periods: [{ first: "2026-01-05", last: "2026-03-01" }] },
  },
};

interface Chart {
  readonly dataset: string;
  readonly type?: "line" | "bar";
  readonly x?: string;
  readonly events?: boolean;
  readonly horizontal?: boolean;
}

const app = (charts: readonly Chart[]): App => ({
  id: "sales",
  title: "Sales",
  datasets: {
    weekly: { measures: [REVENUE.name] },
    earlier: { measures: [REVENUE.name] },
    channels: { measures: [REVENUE.name], dimensions: [CHANNEL.name] },
  },
  layout: charts.map(({ dataset, type = "line", x = WEEK, events, horizontal }, i) => ({
    id: `chart${String(i)}`,
    type,
    at: { x: 0, y: i * 16, w: 6, h: 16 },
    dataset,
    x,
    y: [REVENUE.name],
    ...(events === undefined ? {} : { events }),
    ...(horizontal === undefined ? {} : { horizontal }),
  })),
});

const RESULTS: Readonly<Record<string, DatasetResult>> = {
  weekly: WEEKLY,
  earlier: EARLIER,
  channels: BY_CHANNEL,
};

function renderApp(target: App, events = Promise.resolve(SAMPLE_EVENTS)) {
  const listEvents = vi.fn<(range: EventRange) => Promise<typeof SAMPLE_EVENTS>>(
    async () => events,
  );
  const api = fakeApi({
    runDataset: async (_app, dataset) => Promise.resolve(RESULTS[dataset] ?? WEEKLY),
    listEvents,
  });
  const { container } = render(<AppView app={target} theme={THEME} {...CALENDAR} api={api} />);
  const ready = async () =>
    waitFor(() => {
      expect(container.querySelector("[data-ready]")).not.toBeNull();
    });
  return { listEvents, ready, container };
}

describe("the events an app page's charts mark", () => {
  it("are asked for once, for all the days the charts over time show", async () => {
    const page = renderApp(app([{ dataset: "weekly" }, { dataset: "earlier", type: "bar" }]));
    await page.ready();
    expect(page.listEvents.mock.calls).toEqual([[{ from: "2026-01-05", to: "2026-04-26" }]]);
  });

  it("leaves the start open when one chart has no start date", async () => {
    const target = app([{ dataset: "weekly" }, { dataset: "earlier" }]);
    const earlier: DatasetResult = {
      ...EARLIER,
      current: {
        ...EARLIER.current,
        dates: { match: "in", periods: [{ first: null, last: "2026-03-01" }] },
      },
    };
    const datasets = new Map<string, Load<DatasetAnswer>>([
      ["weekly", { state: "loaded", value: WEEKLY }],
      ["earlier", { state: "loaded", value: earlier }],
    ]);
    const listEvents = vi.fn<(range: EventRange) => Promise<typeof SAMPLE_EVENTS>>(async () =>
      Promise.resolve(SAMPLE_EVENTS),
    );
    const api = fakeApi({ listEvents });
    const { result } = renderHook(() => useEvents(target, datasets, api));
    await waitFor(() => {
      expect(result.current).toEqual(SAMPLE_EVENTS);
    });
    expect(listEvents.mock.calls).toEqual([[{ to: "2026-04-26" }]]);
  });

  it("hold back the page's ready signal until they arrive, so exports show them", async () => {
    const answer = Promise.withResolvers<typeof SAMPLE_EVENTS>();
    const page = renderApp(app([{ dataset: "weekly" }]), answer.promise);
    await waitFor(() => {
      expect(page.listEvents).toHaveBeenCalled();
    });
    expect(page.container.querySelector("[data-ready]")).toBeNull();
    answer.resolve(SAMPLE_EVENTS);
    await page.ready();
  });

  it("aren't asked for when every chart turns its markers off", async () => {
    const page = renderApp(app([{ dataset: "weekly", events: false }]));
    await page.ready();
    expect(page.listEvents).not.toHaveBeenCalled();
  });

  it("aren't asked for by horizontal bars, which have no time axis to mark", async () => {
    const page = renderApp(app([{ dataset: "weekly", type: "bar", horizontal: true }]));
    await page.ready();
    expect(page.listEvents).not.toHaveBeenCalled();
  });

  it("aren't asked for when no chart has time on its x axis", async () => {
    const page = renderApp(app([{ dataset: "channels", type: "bar", x: CHANNEL.name }]));
    await page.ready();
    expect(page.listEvents).not.toHaveBeenCalled();
  });
});

describe("useEvents", () => {
  it("doesn't ask again when the datasets load again with the same days", async () => {
    const target = app([{ dataset: "weekly" }]);
    const listEvents = vi.fn(async () => Promise.resolve(SAMPLE_EVENTS));
    const api = fakeApi({ listEvents });
    const loaded = (): ReadonlyMap<string, Load<DatasetAnswer>> =>
      new Map([["weekly", { state: "loaded", value: WEEKLY }]]);
    const { result, rerender } = renderHook(({ datasets }) => useEvents(target, datasets, api), {
      initialProps: { datasets: loaded() },
    });
    await waitFor(() => {
      expect(result.current).toEqual(SAMPLE_EVENTS);
    });
    rerender({ datasets: new Map([["weekly", LOADING]]) });
    expect(result.current).toBeUndefined();
    rerender({ datasets: loaded() });
    expect(result.current).toEqual(SAMPLE_EVENTS);
    expect(listEvents).toHaveBeenCalledTimes(1);
  });

  const weekly = (): ReadonlyMap<string, Load<DatasetAnswer>> =>
    new Map([["weekly", { state: "loaded", value: WEEKLY }]]);

  it("never displays another event source's markers while the new one loads", async () => {
    const target = app([{ dataset: "weekly" }]);
    const events = Promise.withResolvers<typeof SAMPLE_EVENTS>();
    const initial = fakeApi({ listEvents: async () => Promise.resolve(SAMPLE_EVENTS) });
    const { result, rerender } = renderHook((api) => useEvents(target, weekly(), api), {
      initialProps: initial,
    });
    await waitFor(() => {
      expect(result.current).toEqual(SAMPLE_EVENTS);
    });
    rerender(fakeApi({ listEvents: async () => events.promise }));
    expect(result.current).toBeUndefined();
    await act(async () => {
      events.resolve([]);
      await events.promise;
    });
    expect(result.current).toEqual([]);
  });

  it("reuses recent days but lets old ranges go as filters change", async () => {
    const target = app([{ dataset: "weekly" }]);
    const listEvents = vi.fn(async () => Promise.resolve(SAMPLE_EVENTS));
    const api = fakeApi({ listEvents });
    const { rerender, result } = renderHook(
      (day: string) => {
        const dates: DatasetResult["current"]["dates"] = {
          match: "in",
          periods: [{ first: day, last: day }],
        };
        const value = { ...WEEKLY, current: { ...WEEKLY.current, dates } };
        return useEvents(target, new Map([["weekly", { state: "loaded", value }]]), api);
      },
      { initialProps: "2026-01-01" },
    );
    const show = async (day: string): Promise<void> => {
      rerender(day);
      await act(async () => Promise.resolve());
      expect(result.current).toEqual(SAMPLE_EVENTS);
    };
    await act(async () => Promise.resolve());
    for (let day = 2; day <= 12; day += 1) {
      await show(`2026-01-${String(day).padStart(2, "0")}`);
    }
    await show("2026-01-11");
    expect(listEvents).toHaveBeenCalledTimes(12);
    await show("2026-01-01");
    expect(listEvents).toHaveBeenCalledTimes(13);
  });

  it("asks again once the brand's events change, keeping the markers shown until then", async () => {
    const first = SAMPLE_EVENTS.slice(0, 1);
    const listEvents = vi
      .fn<() => Promise<typeof SAMPLE_EVENTS>>()
      .mockResolvedValueOnce(SAMPLE_EVENTS.slice(0, 1))
      .mockResolvedValue(SAMPLE_EVENTS);
    const target = app([{ dataset: "weekly" }]);
    const { result } = renderHook(() => useEvents(target, weekly(), fakeApi({ listEvents })));
    await waitFor(() => {
      expect(result.current).toEqual(first);
    });
    act(reportEventsChanged);
    expect(result.current).toEqual(first);
    await waitFor(() => {
      expect(result.current).toEqual(SAMPLE_EVENTS);
    });
    expect(listEvents).toHaveBeenCalledTimes(2);
  });

  it.each(["unmount", "range change"])("cancels its pending retry on %s", async (when) => {
    fakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      restoreClock();
    });
    const listEvents = vi
      .fn<() => Promise<typeof SAMPLE_EVENTS>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(SAMPLE_EVENTS);
    const target = app([{ dataset: "weekly" }]);
    const api = fakeApi({ listEvents });
    const { result, rerender, unmount } = renderHook(
      ({ datasets }) => useEvents(target, datasets, api),
      {
        initialProps: { datasets: weekly() },
      },
    );
    await act(async () => Promise.resolve());
    expect(result.current).toEqual([]);
    expect(currentClock().countTimers()).toBe(1);
    if (when === "unmount") {
      unmount();
    } else {
      rerender({ datasets: new Map([["weekly", LOADING]]) });
    }
    expect(currentClock().countTimers()).toBe(0);
  });

  it("asks again a few seconds after a request fails", async () => {
    fakeTimers({ toFake: ["setTimeout"] });
    onTestFinished(() => {
      restoreClock();
    });
    const listEvents = vi
      .fn<() => Promise<typeof SAMPLE_EVENTS>>()
      .mockRejectedValueOnce(new Error("Can't reach Dipper's server."))
      .mockResolvedValue(SAMPLE_EVENTS);
    const target = app([{ dataset: "weekly" }]);
    const { result } = renderHook(() => useEvents(target, weekly(), fakeApi({ listEvents })));
    await eventually(() => {
      expect(result.current).toEqual([]);
    });
    await act(async () => currentClock().tickAsync(3_000));
    await eventually(() => {
      expect(result.current).toEqual(SAMPLE_EVENTS);
    });
    expect(listEvents).toHaveBeenCalledTimes(2);
  });
});
