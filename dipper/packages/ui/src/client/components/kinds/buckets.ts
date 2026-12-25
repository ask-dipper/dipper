// What the charts over x buckets share, a series chart and a combo chart: the dataset's rows as
// the chart's data, the events it marks, and when it has drawn.
import {
  datasetGrouping,
  type Component,
  type DatasetResult,
  type Event,
  type Settled,
} from "@dipper/core/browser";
import { useCallback, type RefObject } from "react";
import type { Load } from "../../data/load.ts";
import { marksEvents } from "../../data/use-events.ts";
import { usePage } from "../../page.ts";
import { loadedValue, useChartDrawn, useDataset, useDrawn, useLevels } from "../dataset.ts";

type Chart = Parameters<typeof marksEvents>[0] & Component;
type SlotMap = ReturnType<typeof usePage>["slotMap"];

/** A chart's data: its buckets, and whether they are of time. */
interface Buckets {
  readonly rows: readonly unknown[];
  readonly time: boolean;
}

/** Turns the dataset's result into the chart's data, or null for a table in its place. */
type Build<C, D> = (
  component: C,
  result: DatasetResult,
  slotMap: SlotMap,
  grouping: readonly string[],
) => D | null;

/** The dataset's result with the chart's data, or null when a table takes the chart's place. */
interface Drawn<D> {
  readonly result: DatasetResult;
  readonly data: D | null;
}

/**
 * Whether there is nothing to plot (the dataset hasn't loaded, a table takes the chart's place, or
 * it has no rows), and whether what is plotted is over time.
 */
function plotOf(data: Buckets | null | undefined): { empty: boolean; time: boolean } {
  const empty = (data?.rows.length ?? 0) === 0;
  return { empty, time: !empty && data?.time === true };
}

interface BucketChart<D> {
  readonly drawn: Load<Drawn<D>>;
  readonly result: DatasetResult | undefined;
  /** The box the chart is drawn in, which says when it has drawn. */
  readonly box: RefObject<HTMLDivElement | null>;
  /** Its reference lines and axis ends, with every number read. */
  readonly levels: Settled;
  /** The events to mark, when the chart marks them. */
  readonly events: readonly Event[] | undefined;
}

/** `waiting` says that something `build` draws with is still on its way. */
export function useBucketChart<C extends Chart, D extends Buckets>(
  component: C,
  build: Build<C, D>,
  waiting = false,
): BucketChart<D> {
  const load = useDataset(component.dataset);
  const { slotMap, app, events, api, savedGrouping } = usePage();
  const dataset = app.datasets?.[component.dataset];
  const draw = useCallback(
    (result: DatasetResult): Drawn<D> => {
      const grouping = dataset === undefined ? (savedGrouping ?? []) : datasetGrouping(dataset);
      return { result, data: build(component, result, slotMap, grouping) };
    },
    [build, component, slotMap, dataset, savedGrouping],
  );
  const drawn = useDrawn(load, draw);
  const loaded = loadedValue(drawn);
  const { empty, time } = plotOf(loaded?.data);
  const marks = marksEvents(component);
  const levels = useLevels(component);
  // An export waits for the events a chart over time marks, as it waits for its data.
  const awaitsEvents = time && marks && api.listEvents !== undefined;
  const waits = [levels.waiting, waiting, awaitsEvents && events === undefined];
  const settled = load.state !== "loading" && !waits.includes(true);
  const box = useChartDrawn(component.id, settled, empty);
  return { drawn, result: loaded?.result, box, levels, events: marks ? events : undefined };
}
