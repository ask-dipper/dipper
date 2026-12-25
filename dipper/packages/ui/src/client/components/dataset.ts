// What the kinds that draw a dataset share: the dataset's load from the page, and what it holds.
import {
  levelCells,
  settledLevels,
  type Component,
  loadedLayers,
  type DatasetResult,
  type LayerRead,
  type LevelRows,
  type SeriesComponent,
} from "@dipper/core/browser";
import { useCallback, useMemo, useRef, type RefObject } from "react";
import { LOADING, type Load } from "../data/load.ts";
import { useReportDrawn } from "../data/ready.tsx";
import { usePage } from "../page.ts";

export function useDataset(name: string): Load<DatasetResult> {
  return usePage().datasets.get(name) ?? LOADING;
}

/** A load's rows, for a number read from them. */
const rowsIn = (load: Load<DatasetResult> | undefined): LevelRows => {
  if (load?.state === "failed") {
    return { problem: load.message };
  }
  return load?.state === "loaded" ? { rows: load.value.current.rows } : undefined;
};

/** What the component's lines, scales and highlights are drawn with, from the data they read. */
export function useLevels(component: Component): ReturnType<typeof settledLevels> {
  const { datasets } = usePage();
  const reads = useMemo(() => levelCells(component).length > 0, [component]);
  // Without one that reads data, they stay the same as datasets load, and so does what holds them.
  const loads = reads ? datasets : undefined;
  return useMemo(
    () => settledLevels(component, (name) => rowsIn(loads?.get(name))),
    [component, loads],
  );
}

/** The chart's layers whose data has come, and whether any is still on its way. */
export function useLayers(component: SeriesComponent): {
  readonly layers: ReturnType<typeof loadedLayers>;
  readonly waiting: boolean;
} {
  const { app, datasets } = usePage();
  const loads = component.layers === undefined ? undefined : datasets;
  return useMemo(() => {
    const layers = loadedLayers(component, app.datasets, (name) => layerIn(loads?.get(name)));
    return { layers, waiting: layers.length < (component.layers?.length ?? 0) };
  }, [component, app.datasets, loads]);
}

const layerIn = (load: Load<DatasetResult> | undefined): LayerRead | undefined =>
  load?.state === "failed" ? { problem: load.message } : load && loadedValue(load);

export const loadedValue = <T>(load: Load<T>): T | undefined =>
  load.state === "loaded" ? load.value : undefined;

/**
 * The dataset's load with what a chart draws from its result, built once per result. `build` must
 * keep its identity between draws, as one from useCallback does.
 */
export function useDrawn<T>(
  load: Load<DatasetResult>,
  build: (result: DatasetResult) => T,
): Load<T> {
  return useMemo(
    () => (load.state === "loaded" ? { state: "loaded", value: build(load.value) } : load),
    [load, build],
  );
}

/** A field's number in each row, in the rows' order, which for a line is the dates'. */
export const numbersOf = (
  rows: readonly Readonly<Record<string, unknown>>[],
  field: string,
): (number | null)[] =>
  rows.map((row) => {
    const value = row[field];
    return typeof value === "number" ? value : null;
  });

export const hasNoRows = (result: DatasetResult): boolean => result.current.rows.length === 0;

/**
 * Reports a chart as drawn, and gives the ref of the box it is drawn in. A chart sizes itself
 * after the first paint, so it has drawn once its SVG has a width; one with no plot has none.
 */
export function useChartDrawn(
  id: string,
  settled: boolean,
  empty: boolean,
): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  const isDrawn = useCallback(
    () => empty || (box.current?.querySelector("svg")?.clientWidth ?? 0) > 0,
    [empty],
  );
  useReportDrawn(id, settled, isDrawn);
  return box;
}
