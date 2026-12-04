// Fetches the events a page's charts mark, once for the dates its charts over time show, not once
// per chart (concept/business-context.md#what-uses-them). Each chart then marks those in its own
// range.
import {
  combo,
  datasetGrouping,
  placedComponents,
  series,
  type App,
  type ComboComponent,
  type Event,
  type SeriesComponent,
} from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppApi, DatasetAnswer, EventRange } from "../api.ts";
import { useEventsChanges } from "./change-signal.ts";
import { settle, type Load } from "./load.ts";
import { seriesSpecOf } from "./combo.ts";
import { hasTimeAxis } from "./series.ts";

type Chart = SeriesComponent | ComboComponent;
interface Period {
  readonly first: string | null;
  readonly last: string | null;
}

/** How many times a failed request is made again, and how long each waits. */
const RETRIES = 2;
const RETRY_MS = 3_000;

/**
 * Whether the chart marks events, when its x axis turns out to be time. On unless it says not.
 * Horizontal bars have no time axis to mark them on.
 */
export function marksEvents(component: Chart): boolean {
  return component.events !== false && !("horizontal" in component && component.horizontal);
}

/**
 * The events for the page's charts, or undefined while the datasets they read load, when no chart
 * over time marks events, or where the page can't list events. A failure marks nothing, and is
 * tried again a few seconds later. Each range is fetched once, and once more whenever the brand's
 * events change: datasets that load again with the same days reuse what came back.
 */
export function useEvents(
  app: App,
  datasets: ReadonlyMap<string, Load<DatasetAnswer>>,
  api: AppApi,
): readonly Event[] | undefined {
  const charts = useMemo(() => markingCharts(app), [app]);
  const range = useMemo(() => rangeOf(app, charts, datasets), [app, charts, datasets]);
  const from = range?.from;
  const to = range?.to;
  const key = range === undefined ? undefined : `${from ?? ""}..${to ?? ""}`;
  const { listEvents } = api;
  const [fetched, setFetched] = useState<ReadonlyMap<string, readonly Event[]>>(new Map());
  const changes = useEventsChanges();
  const finished = useRef(new Map<string, { listEvents: AppApi["listEvents"]; changes: number }>());
  useEffect(() => {
    const previous = key === undefined ? undefined : finished.current.get(key);
    if (
      key === undefined ||
      listEvents === undefined ||
      (previous?.listEvents === listEvents && previous.changes === changes)
    ) {
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const days = { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
    const ask = (attempt: number): void => {
      void settle(listEvents(days)).then((load) => {
        if (!live) {
          return;
        }
        if (load.state === "loaded") {
          setFetched((before) => new Map(before).set(key, load.value));
        } else {
          // Keep earlier markers, or mark nothing until another attempt succeeds.
          setFetched((before) => (before.has(key) ? before : new Map(before).set(key, [])));
          if (attempt < RETRIES) {
            timer = setTimeout(() => {
              ask(attempt + 1);
            }, RETRY_MS);
            return;
          }
        }
        finished.current.set(key, { listEvents, changes });
      });
    };
    ask(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, from, to, listEvents, changes]);
  return key === undefined ? undefined : fetched.get(key);
}

/** The series and combo charts that mark events. */
function markingCharts(app: App): readonly Chart[] {
  return placedComponents(app).flatMap(({ component }) =>
    (series.is(component) || combo.is(component)) && marksEvents(component) ? [component] : [],
  );
}

/**
 * The days that the charts over time show together, once every chart that marks events has its
 * data. A side any of them leaves open stays open. Undefined while one loads, and when none of
 * them has time on its x axis.
 */
function rangeOf(
  app: App,
  charts: readonly Chart[],
  datasets: ReadonlyMap<string, Load<DatasetAnswer>>,
): EventRange | undefined {
  const loads = charts.map((chart) => [chart, datasets.get(chart.dataset)] as const);
  if (loads.some(([, load]) => load === undefined || load.state === "loading")) {
    return undefined;
  }
  const periods = loads.flatMap(([chart, load]) => {
    if (load?.state !== "loaded") {
      return [];
    }
    const dataset = app.datasets?.[chart.dataset];
    const grouping = dataset === undefined ? [] : datasetGrouping(dataset);
    const spec = combo.is(chart) ? seriesSpecOf(chart) : chart;
    return hasTimeAxis(spec, load.value, grouping) ? periodsOf(load.value) : [];
  });
  return periods.length === 0 ? undefined : spanOf(periods);
}

/** The periods a dataset shows. One without a date filter shows every day. */
function periodsOf(result: DatasetAnswer): readonly Period[] {
  const { dates } = result.current;
  return dates?.match === "in" ? dates.periods : [{ first: null, last: null }];
}

function spanOf(periods: readonly Period[]): EventRange {
  const firsts = periods.map((period) => period.first);
  const lasts = periods.map((period) => period.last);
  const sorted = (days: readonly (string | null)[]) =>
    days.flatMap((day) => day ?? []).toSorted((a, b) => a.localeCompare(b));
  const from = firsts.includes(null) ? undefined : sorted(firsts)[0];
  const to = lasts.includes(null) ? undefined : sorted(lasts).at(-1);
  return {
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}
