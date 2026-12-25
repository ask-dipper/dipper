// Oversized charts keep their original rows rather than combining unlike metrics.
import type { DatasetResult, Formats } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { DataTable } from "./data-table.tsx";

interface ChartTableProps {
  readonly result: DatasetResult;
  /** The formats the chart sets, in place of the model's. */
  readonly formats?: Formats | undefined;
}

export function ChartTable({ result, formats }: ChartTableProps): ReactNode {
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p role="status" className="text-body text-fg-2">
        This chart is too large. Showing a table instead. Narrow your filters to see the chart.
        {result.comparison === null
          ? null
          : " Only current-period rows are shown, not the comparison."}
      </p>
      <div className="min-h-0 flex-1">
        <DataTable result={result} formats={formats} />
      </div>
    </div>
  );
}
