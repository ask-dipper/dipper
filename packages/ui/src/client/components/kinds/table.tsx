// A table on the page: its dataset's rows in the columns it names, or all of them. While editing
// is on, a column resized by hand keeps its width (concept/apps.md#column-widths-and-wrapping).
import {
  datasetGrouping,
  withLabels,
  type Component,
  type DatasetResult,
} from "@dipper/core/browser";
import { useMemo, type ReactNode } from "react";
import { titleOf } from "../../data/format.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { update, useEdit } from "../../layout/edit/context.ts";
import { usePage } from "../../page.ts";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { DataTable } from "../data-table.tsx";
import { Frame } from "../frame.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { withCellPart } from "../table-widths.ts";
import { hasNoRows, loadedValue, useDataset } from "../dataset.ts";

type TableComponent = Extract<Component, { type: "table" }>;

const TILE = { skeleton: <TableSkeleton /> };

/**
 * A table's measures, the number columns it shows that the rows aren't grouped by, as a chart's
 * title names its measures.
 */
function tableTitle(
  shown: readonly string[] | undefined,
  grouping: readonly string[],
  result: DatasetResult | undefined,
): string | undefined {
  const columns = result?.columns.filter(
    (c) =>
      c.type === "number" &&
      !grouping.includes(c.name) &&
      (shown === undefined || shown.includes(c.name)),
  );
  return titleOf(columns ?? []);
}

export function TableView({ component }: { component: TableComponent }): ReactNode {
  const read = useDataset(component.dataset);
  const { labels } = component;
  // The dataset's columns under the table's labels, for its headers, title, and totals.
  const load = useMemo(
    () =>
      read.state === "loaded"
        ? { ...read, value: { ...read.value, columns: withLabels(read.value.columns, labels) } }
        : read,
    [read, labels],
  );
  const dataset = usePage().app.datasets?.[component.dataset];
  useReportDrawn(component.id, load.state !== "loading");
  const grouping = dataset === undefined ? [] : datasetGrouping(dataset);
  const title = component.title ?? tableTitle(component.columns, grouping, loadedValue(load));
  const edit = useEdit();
  const onWidth =
    edit === undefined
      ? undefined
      : (field: string, width: number | undefined): void =>
          void edit(
            update(component.id, { cells: withCellPart(component.cells, field, "width", width) }),
          );
  return (
    <Frame id={component.id} title={title} dataset={component.dataset}>
      <Loaded load={load} tile={TILE}>
        {(result) =>
          hasNoRows(result) ? (
            <TileEmpty />
          ) : (
            <DataTable
              result={result}
              columns={component.columns}
              formats={component}
              totals={component.totals}
              painted={component}
              partial={dataset !== undefined && "limit" in dataset}
              onWidth={onWidth}
            />
          )
        }
      </Loaded>
    </Frame>
  );
}
