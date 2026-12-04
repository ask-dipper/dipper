// A fixed-method Analysis result (concept/statistics.md#result): the verdict in plain words and
// how sure it is, with the method, its numbers, and what it assumes behind "How this was worked
// out" for whoever wants them.
import type { AnalysisResult, DatasetResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { More } from "./more.tsx";
import { DataTable } from "../components/data-table.tsx";
import { formatCell, formatNumber, type Cell } from "../data/format.ts";

type Row = AnalysisResult["table"]["rows"][number];

/** How many unusual periods the card lists before it counts the rest. */
const LISTED = 3;

/** A p-value as people who read them expect it: two figures, and never a row of zeros. */
function pValue(value: number): string {
  return value < 0.001 ? "p < 0.001" : `p = ${value.toPrecision(2).replace(/\.?0+$/, "")}`;
}

/** A setting's name as words: baseline_points is Baseline points. */
function words(name: string): string {
  const text = name.replaceAll("_", " ");
  return text.slice(0, 1).toUpperCase() + text.slice(1);
}

const shown = (value: Cell): string =>
  typeof value === "number" ? formatNumber(value) : String(value);

/** The measured size and the test's p-value, for the reader who wants the numbers. */
function evidenceLine({ strength, confidence }: AnalysisResult): string | undefined {
  const parts = [
    strength.value === null ? undefined : `${strength.label}: ${formatNumber(strength.value)}`,
    confidence.p_value === null ? undefined : pValue(confidence.p_value),
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** The periods an anomaly result found unusual, each against what was expected. */
function Unusual({ result }: { readonly result: AnalysisResult }): ReactNode {
  const period = result.table.columns.find(({ name }) => name === "period");
  const rows = result.table.rows.filter((row) => row["unusual"] === true);
  if (period === undefined || rows.length === 0) {
    return null;
  }
  const line = (row: Row): string => {
    const events = result.events?.find((at) => at.period === row["period"])?.events ?? [];
    const range = `${shown(row["lower"] ?? null)} to ${shown(row["upper"] ?? null)}`;
    return [
      `${formatCell(row["period"], period)}: ${shown(row["value"] ?? null)}, against an expected ${range}`,
      ...events.map((event) => event.title),
    ].join(" · ");
  };
  const more = rows.length - LISTED;
  return (
    <ul className="flex flex-col gap-0.5 text-[13px] wrap-anywhere text-fg-2">
      {rows.slice(0, LISTED).map((row) => (
        <li key={String(row["period"])}>{line(row)}</li>
      ))}
      {more > 0 ? <li>and {more} more, in the table below</li> : null}
    </ul>
  );
}

/** The method, its numbers and settings, what it assumes, and the rows behind the verdict. */
function Worked({ result }: { readonly result: AnalysisResult }): ReactNode {
  const { method, table } = result;
  const evidence = evidenceLine(result);
  const dataset: DatasetResult = {
    columns: table.columns,
    current: { dates: null, rows: table.rows, truncated: table.truncated },
    comparison: null,
    note: null,
  };
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[13px] wrap-anywhere text-fg-2">
      <p>
        {method.name} · {formatNumber(method.points)} observations
      </p>
      {evidence === undefined ? null : <p>{evidence}</p>}
      {method.notes?.map((note) => (
        <p key={note}>{note}</p>
      ))}
      <dl className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 tabular-nums">
        {Object.entries(method.settings).map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="min-w-0 wrap-anywhere">{words(name)}</dt>
            <dd className="min-w-0 wrap-anywhere text-foreground">{shown(value)}</dd>
          </div>
        ))}
      </dl>
      {table.rows.length === 0 ? null : (
        <div className="h-64">
          <DataTable result={dataset} />
        </div>
      )}
    </div>
  );
}

export function AnalysisCard({ result }: { readonly result: AnalysisResult }): ReactNode {
  // A result saved before methods said how sure they are in plain words has only jargon here.
  const sure = result.method.notes === undefined ? "" : result.confidence.label;
  return (
    <section
      aria-label="Analysis"
      className="flex min-w-0 flex-col gap-2 rounded-panel border bg-background p-3 text-sm"
    >
      <p className="flex flex-wrap items-center gap-2 text-xs">
        <span title={result.method.name} className="rounded bg-sunken px-2 py-1 font-medium">
          Analysis
        </span>
        {sure === "" ? null : <span className="text-fg-2">{sure}</span>}
      </p>
      <p className="text-pretty wrap-anywhere">{result.verdict}</p>
      <Unusual result={result} />
      {result.warnings.map((warning) => (
        <p key={warning} className="text-[13px] text-pretty wrap-anywhere text-fg-2">
          {warning}
        </p>
      ))}
      <More label="How this was worked out">
        <Worked result={result} />
      </More>
    </section>
  );
}
