// What the charts over x buckets share, a series chart and a combo chart: the dataset's rows as
// the chart's data, and when it has drawn.
import {
  datasetGrouping,
  type ComboComponent,
  type DatasetResult,
  type SeriesComponent,
  type Settled,
} from "@dipper/core/browser";
import { useCallback, type RefObject } from "react";
import type { Load } from "../../data/load.ts";
import { usePage } from "../../page.ts";
import { loadedValue, useChartDrawn, useDataset, useDrawn, useLevels } from "../dataset.ts";

type Chart = SeriesComponent | ComboComponent;
type SlotMap = ReturnType<typeof usePage>["slotMap"];

/** A chart's data: its buckets. */
interface Buckets {
  readonly rows: readonly unknown[];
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

interface BucketChart<D> {
  readonly drawn: Load<Drawn<D>>;
  readonly result: DatasetResult | undefined;
  /** The box the chart is drawn in, which says when it has drawn. */
  readonly box: RefObject<HTMLDivElement | null>;
  /** Its reference lines and axis ends, with every number read. */
  readonly levels: Settled;
}

/** `waiting` says that something `build` draws with is still on its way. */
export function useBucketChart<C extends Chart, D extends Buckets>(
  component: C,
  build: Build<C, D>,
  waiting = false,
): BucketChart<D> {
  const load = useDataset(component.dataset);
  const { slotMap, app, savedGrouping } = usePage();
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
  // The dataset hasn't loaded, a table takes the chart's place, or it has no rows.
  const empty = (loaded?.data?.rows.length ?? 0) === 0;
  const levels = useLevels(component);
  const settled = load.state !== "loading" && !levels.waiting && !waiting;
  const box = useChartDrawn(component.id, settled, empty);
  return { drawn, result: loaded?.result, box, levels };
}
