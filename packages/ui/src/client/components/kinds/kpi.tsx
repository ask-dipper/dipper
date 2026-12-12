// A KPI on the page: one number of its dataset in a short tile, and with `sparkline`, a small
// line of it over its dates beneath, dashed under it for the comparison
// (concept/apps.md#components).
import {
  comparedValue,
  compareDataset,
  compareSource,
  type Component,
  type DatasetResult,
  type NumberFormat,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { columnLabel, formatCell, formatNumber } from "../../data/format.ts";
import { sparklineRead } from "../../data/use-datasets.ts";
import { LOADING, type Load } from "../../data/load.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { usePage } from "../../page.ts";
import { KpiSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Kpi, kpiTitle, type Compared } from "../kpi.tsx";
import { Sparkline } from "../sparkline.tsx";
import { scrubWith, type Inspect } from "../sparkline-scrub.tsx";
import { hasNoRows, loadedValue, useDataset } from "../dataset.ts";
import type { Drawing } from "./drawing.ts";

type KpiComponent = Extract<Component, { type: "kpi" }>;

const TILE = { skeleton: <KpiSkeleton />, compact: true };

/** The read of the KPI's sparkline, or undefined when it has none. */
function useSparkline(component: KpiComponent): Load<DatasetResult> | undefined {
  const { datasets } = usePage();
  const read = sparklineRead(component);
  return read === undefined ? undefined : (datasets.get(read) ?? LOADING);
}

/**
 * The value the KPI's `compare` names, read from its own dataset or the one it names, or undefined
 * when the KPI compares periods. Until that dataset loads, or where it fails, the value isn't
 * known, and the number shows without a change.
 */
function useCompared(component: KpiComponent): { compared?: Compared; settled: boolean } {
  const load = useDataset(compareDataset(component) ?? component.dataset);
  const source = compareSource(component);
  if (source === undefined || component.compare === undefined) {
    return { settled: true };
  }
  const value =
    "value" in source || load.state === "loaded"
      ? comparedValue(source, loadedValue(load)?.current.rows ?? [])
      : undefined;
  return {
    compared: { label: component.compare.label, value },
    settled: "value" in source || load.state !== "loading",
  };
}

function KpiView({ component }: { component: KpiComponent }): ReactNode {
  const load = useDataset(component.dataset);
  const sparkline = useSparkline(component);
  const { compared, settled } = useCompared(component);
  const { timezone } = usePage();
  useReportDrawn(
    component.id,
    load.state !== "loading" && sparkline?.state !== "loading" && settled,
  );
  const title = component.title ?? kpiTitle(component.field, loadedValue(load));
  return (
    <Frame id={component.id} title={title} dataset={component.dataset} metric={component.field}>
      <Loaded load={load} tile={TILE}>
        {(result) =>
          hasNoRows(result) ? (
            <TileEmpty compact />
          ) : (
            <div className="flex h-full min-w-0 flex-col gap-2">
              <div className="min-w-0 flex-1">
                <Kpi
                  id={component.id}
                  field={component.field}
                  result={result}
                  format={component.format}
                  dates={component.dates}
                  compareNamed={false}
                  better={component.better}
                  compared={compared}
                  ago={component.ago === true ? timezone : undefined}
                />
              </div>
              {sparkline === undefined ? null : (
                <KpiSparkline field={component.field} format={component.format} load={sparkline} />
              )}
            </div>
          )
        }
      </Loaded>
    </Frame>
  );
}

interface KpiSparklineProps {
  readonly field: string;
  /** The format the KPI sets, in place of the model's. */
  readonly format?: NumberFormat | undefined;
  readonly load: Load<DatasetResult>;
}

/**
 * The line once its rows load. It shrinks to the room the tile leaves, and while it loads, or
 * where it fails, the number shows alone: the line only adds to it. Scrubbing it reads each
 * date's value, written as the number is.
 */
function KpiSparkline({ field, format, load }: KpiSparklineProps): ReactNode {
  if (load.state !== "loaded") {
    return null;
  }
  const { current, comparison } = load.value;
  return (
    <div data-slot="sparkline" className="flex h-10 min-h-0">
      <Sparkline
        current={valuesOf(current.rows, field)}
        previous={valuesOf(comparison?.rows ?? [], field)}
        className="h-full"
        wrap={scrubWith(inspectOf(load.value, field, format))}
      />
    </div>
  );
}

/** Each current row's date and value, as the callout writes them, or none without the column. */
function inspectOf(
  { columns, current }: DatasetResult,
  field: string,
  format: NumberFormat | undefined,
): Inspect | undefined {
  const column = columns.find((c) => c.name === field);
  if (column === undefined) {
    return undefined;
  }
  const date = columns.find((c) => c.type === "time");
  const points = current.rows.map((row) => {
    const value = row[field];
    return {
      date: date === undefined ? "" : formatCell(row[date.name], date),
      value: typeof value === "number" ? formatNumber(value, column.format, format) : "–",
    };
  });
  return { label: columnLabel(column), points };
}

/** The field in each row, in the rows' order, which is the dates'. */
function valuesOf(rows: DatasetResult["current"]["rows"], field: string): (number | null)[] {
  return rows.map((row) => {
    const value = row[field];
    return typeof value === "number" ? value : null;
  });
}

/** A KPI's states fit on two lines, and in a chat it is as tall as its number. */
export const drawKpi = (component: KpiComponent): Drawing => ({
  view: <KpiView component={component} />,
  compact: true,
});
