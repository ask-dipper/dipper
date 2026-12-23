// What the kinds that draw a dataset share: the dataset's load from the page, and what it holds.
import type { DatasetResult } from "@dipper/core/browser";
import { useCallback, useMemo, useRef, type RefObject } from "react";
import { LOADING, type Load } from "../data/load.ts";
import { useReportDrawn } from "../data/ready.tsx";
import { usePage } from "../page.ts";

export function useDataset(name: string): Load<DatasetResult> {
  return usePage().datasets.get(name) ?? LOADING;
}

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
