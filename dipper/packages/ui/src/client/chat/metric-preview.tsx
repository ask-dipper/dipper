// A new metric's preview (concept/metrics.md#adding-a-metric): what the draft would add and its
// numbers before anyone publishes it. The definition and the numbers come from draft.preview's
// result, never from the agent's words, so the card and the metric can't differ.
//
// It reads top to bottom as a person checks a metric: what it is, its number, how that number
// moved over the year, and how it is calculated. The month-by-month rows are there for whoever
// opens them.
import type { MetricPreviewResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { numbersOf } from "../components/dataset.ts";
import { Sparkline } from "../components/sparkline.tsx";
import { columnLabel, formatCell } from "../data/format.ts";
import { DraftCard, NoNumbers, Period } from "./draft-card.tsx";
import { monthOf, MonthTable } from "./month-table.tsx";
import { More } from "../components/more.tsx";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

type Table = NonNullable<MetricPreviewResult["total"]>;
type Row = Table["rows"][number];

/**
 * The new metric's number, large, over one quiet line: the period, then the metrics beside it.
 * The period's exact days show on hover, for whoever needs them.
 */
function Headline({ preview, table }: { preview: MetricPreviewResult; table: Table }): ReactNode {
  const [row] = table.rows;
  const drafted = table.columns.find((column) => column.name === preview.name);
  if (row === undefined || drafted === undefined) {
    return <p className="text-label text-fg-2">No rows in this period.</p>;
  }
  const beside = table.columns.filter((column) => column.name !== preview.name);
  const { days } = preview;
  const now = preview.before?.total.rows[0]?.[preview.name];
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-display leading-none font-semibold tracking-tight tabular-nums">
        {formatCell(row[drafted.name] ?? null, drafted)}
      </p>
      <p className="text-label wrap-anywhere text-fg-3">
        <Period days={days} />
        {now === undefined ? null : (
          <span>
            {" · "}Now{" "}
            <span className="font-medium text-fg-2 tabular-nums">{formatCell(now, drafted)}</span>
          </span>
        )}
        {beside.map((column) => (
          <span key={column.name}>
            {" · "}
            {columnLabel(column)}{" "}
            <span className="font-medium text-fg-2 tabular-nums">
              {formatCell(row[column.name] ?? null, column)}
            </span>
          </span>
        ))}
      </p>
    </div>
  );
}

/** The metric as it is now in each of the table's months, for a draft that changes one. */
function nowByMonth(preview: MetricPreviewResult, table: Table): (Row[string] | undefined)[] {
  const before = preview.before?.byMonth;
  if (before === null || before === undefined) {
    return [];
  }
  const byMonth = new Map(before.rows.map((row) => [monthOf(before, row), row[preview.name]]));
  return table.rows.map((row) => byMonth.get(monthOf(table, row)));
}

/**
 * The metric over the last 12 completed months as a line, between its first and last month. A
 * draft that changes a metric draws the metric as it is now dashed beneath.
 */
function Trend({ preview, table }: { preview: MetricPreviewResult; table: Table }): ReactNode {
  const values = numbersOf(table.rows, preview.name);
  const [first] = table.rows;
  const last = table.rows.at(-1);
  if (first === undefined || last === undefined || values.filter((v) => v !== null).length < 2) {
    return null;
  }
  return (
    <figure className="flex flex-col gap-1.5">
      <Sparkline
        current={values}
        previous={nowByMonth(preview, table).map((v) => (typeof v === "number" ? v : null))}
        className="h-12"
      />
      <figcaption className="flex justify-between text-caption text-fg-3 tabular-nums">
        <span>{monthOf(table, first)}</span>
        <span>{monthOf(table, last)}</span>
      </figcaption>
    </figure>
  );
}

/** The metric's numbers, or why the person gets none. */
function Numbers({ preview }: { readonly preview: MetricPreviewResult }): ReactNode {
  const { hidden, total, byMonth } = preview;
  if (hidden !== undefined || total === null) {
    return <NoNumbers why={hidden} />;
  }
  return (
    <>
      <Headline preview={preview} table={total} />
      {byMonth === null ? null : <Trend preview={preview} table={byMonth} />}
      {byMonth === null || byMonth.rows.length === 0 ? null : (
        <More label="Each month">
          <div className="min-w-0 overflow-x-auto">
            <MonthTable
              table={byMonth}
              label={(column) =>
                column.name === preview.name ? preview.title : columnLabel(column)
              }
              draft={{ name: preview.name, now: nowByMonth(preview, byMonth) }}
            />
          </div>
        </More>
      )}
    </>
  );
}

export function MetricPreviewCard({
  preview,
}: {
  readonly preview: MetricPreviewResult;
}): ReactNode {
  const say = useWording(CHAT);
  const { name, sql, filter } = preview;
  return (
    <DraftCard
      kind="metric"
      title={preview.title}
      description={preview.description}
      visibleTo={preview.visibleTo}
      warnings={preview.warnings}
      definition={[
        ["Name", name],
        ...(sql === undefined ? [] : [[say("metricSql"), sql] as const]),
        ...(filter === undefined ? [] : [["Filter", filter] as const]),
      ]}
    >
      <Numbers preview={preview} />
    </DraftCard>
  );
}
