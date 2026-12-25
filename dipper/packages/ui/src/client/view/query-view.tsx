// A query's rows in a chat, drawn as the component their shape calls for (shape.ts), with a switch
// to the same rows as a table, and the time the data is complete up to, as every chat answer
// shows it (concept/chat.md). It draws the rows the tool returned, and never queries again. A
// small bird signs the card's bottom right corner, and says "Made with Dipper" on hover.
import {
  type DatasetResult,
  type QueryResult,
  type ThemeResult,
  chartData,
} from "@dipper/core/browser";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { ChartTable } from "../components/chart-table.tsx";
import { ComboChart } from "../components/combo-chart.tsx";
import { DataTable } from "../components/data-table.tsx";
import { Kpi } from "../components/kpi.tsx";
import { SeriesChart } from "../components/series-chart.tsx";
import { AsOfTime } from "../components/as-of-time.tsx";
import { Bird } from "../brand/bird.tsx";
import { comboData } from "../data/combo.ts";
import { titleOf } from "../data/format.ts";
import type { QueryContext } from "../host-api.ts";
import { QueryDetails } from "./query-details.tsx";
import { shapeOf, unitSplit, type Shape } from "./shape.ts";
import { useDark } from "../theme/mode.ts";

interface QueryViewProps {
  readonly result: QueryResult;
  readonly theme: ThemeResult;
  /** The time the rows are complete up to, as an ISO instant, when the tool knows it. */
  readonly asOf?: string | null | undefined;
  readonly queryContext?: QueryContext | undefined;
  /** The client's time zone, which the time is shown in. */
  readonly timezone: string;
}

export function QueryView({
  result,
  theme,
  asOf,
  timezone,
  queryContext,
}: QueryViewProps): ReactNode {
  const shape = shapeOf(result);
  const [asTable, setAsTable] = useState(false);
  // The components draw a dataset's result, which holds the query's rows as its current period.
  const dataset = useMemo<DatasetResult>(
    () => ({
      columns: result.columns,
      current: { dates: null, rows: result.rows, truncated: result.truncated },
      comparison: null,
      note: null,
    }),
    [result],
  );
  const measures = result.columns.filter((c) => c.type === "number");
  // A view follows its host's mode, and a theme's series colors differ between the two.
  const dark = useDark();
  const colors: CSSProperties = dark ? theme.chart.dark : theme.chart.light;
  return (
    <section
      className="flex flex-col gap-2 rounded-card border bg-card p-4 text-card-foreground"
      style={colors}
    >
      <header className="flex min-h-6 items-center gap-2">
        <h2 className="mr-auto truncate text-body font-medium text-fg-2">{titleOf(measures)}</h2>
        {typeof asOf === "string" ? <AsOf asOf={asOf} timezone={timezone} /> : null}
        {shape === "table" ? null : (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={asTable}
            onClick={() => {
              setAsTable(!asTable);
            }}
          >
            Table
          </Button>
        )}
      </header>
      <QueryDetails result={result} context={queryContext} />
      {typeof asOf !== "string" ? (
        <p className="text-caption text-fg-2">
          Dipper can&apos;t tell how current the data is. Check Data health in Dipper.
        </p>
      ) : null}
      {asTable || shape === "table" ? (
        <div className="h-80">
          <DataTable result={dataset} />
        </div>
      ) : (
        <Drawn shape={shape} result={dataset} slotMap={theme.colors} />
      )}
      <Signature />
    </section>
  );
}

/**
 * The bird in the card's corner. Only the bird is the hover target; its words show to its left
 * while it is hovered, and screen readers always read them. The row is reversed so the words can
 * follow the bird in the markup, as a peer that reacts to its hover.
 */
function Signature(): ReactNode {
  return (
    <footer className="flex flex-row-reverse items-center gap-1.5">
      <span className="group/bird peer flex">
        <Bird size={16} blinksOnHover />
      </span>
      <span className="text-caption text-fg-2 opacity-0 transition-opacity peer-hover:opacity-100">
        Made with Dipper
      </span>
    </footer>
  );
}

/** "As of 6:00 AM", as the page's filter bar says it, in plain text that follows the host's look. */
function AsOf({ asOf, timezone }: { asOf: string; timezone: string }): ReactNode {
  return (
    <p className="shrink-0 text-caption text-fg-2">
      <AsOfTime asOf={asOf} timezone={timezone} />
    </p>
  );
}

function renderChart(
  shape: Exclude<Shape, "table" | "kpi">,
  measures: string[],
  result: DatasetResult,
  slotMap: ThemeResult["colors"],
): ReactNode {
  const split = unitSplit(result.columns);
  if (shape === "combo" && split.kind === "dual") {
    const data = comboData({ bars: split.left, lines: split.right }, result, slotMap);
    return data === null ? <ChartTable result={result} /> : <ComboChart data={data} />;
  }
  const right = shape === "line" && split.kind === "dual" ? split.right : undefined;
  const data = chartData(
    { y: measures, ...(right === undefined ? {} : { right }) },
    result,
    slotMap,
  );
  return data === null ? (
    <ChartTable result={result} />
  ) : (
    <SeriesChart kind={shape === "combo" ? "bar" : shape} data={data} />
  );
}

function Drawn({
  shape,
  result,
  slotMap,
}: {
  shape: Exclude<Shape, "table">;
  result: DatasetResult;
  slotMap: ThemeResult["colors"];
}): ReactNode {
  const measures = result.columns.filter((c) => c.type === "number").map((c) => c.name);
  if (shape === "kpi") {
    return <Kpi field={measures[0] ?? ""} result={result} periodUnknown />;
  }
  return <div className="h-80">{renderChart(shape, measures, result, slotMap)}</div>;
}
