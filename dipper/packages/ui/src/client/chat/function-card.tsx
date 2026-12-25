// What a function worked out (concept/functions.md#result): its summary and warnings, with its other
// values and its tables behind "How this was worked out" for whoever wants them.
import type { DatasetResult, FunctionResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { More } from "../components/more.tsx";
import { DataTable } from "../components/data-table.tsx";
import { formatNumber } from "../data/format.ts";

type Table = FunctionResult["tables"][string];

/** A name as words: change_per_period is Change per period. */
function words(name: string): string {
  const text = name.replaceAll("_", " ");
  return text.slice(0, 1).toUpperCase() + text.slice(1);
}

function shown(value: unknown): string {
  if (typeof value === "number") {
    return formatNumber(value);
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

const datasetOf = ({ columns, rows, truncated }: Table): DatasetResult => ({
  columns,
  current: { dates: null, rows, truncated },
  comparison: null,
  note: null,
});

/** The function, whatever it returned beside its tables, and each table. */
function Worked({ result }: { readonly result: FunctionResult }): ReactNode {
  const values = Object.entries(result.values);
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label wrap-anywhere text-fg-2">
      <p>{result.function}</p>
      {values.length === 0 ? null : (
        <dl className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 tabular-nums">
          {values.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="min-w-0 wrap-anywhere">{words(name)}</dt>
              <dd className="min-w-0 wrap-anywhere text-foreground">{shown(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {Object.entries(result.tables).map(([name, table]) =>
        table.rows.length === 0 ? null : (
          <figure key={name} className="flex min-w-0 flex-col gap-1">
            <figcaption>{words(name)}</figcaption>
            <div className="h-64">
              <DataTable result={datasetOf(table)} />
            </div>
          </figure>
        ),
      )}
    </div>
  );
}

export function FunctionCard({ result }: { readonly result: FunctionResult }): ReactNode {
  return (
    <section
      aria-label="Function result"
      className="flex min-w-0 flex-col gap-2 rounded-card border bg-background p-3 text-body"
    >
      <p className="flex flex-wrap items-center gap-2 text-caption">
        <span title={result.function} className="rounded-chip bg-sunken px-2 py-1 font-medium">
          Not governed
        </span>
        {result.draft === true ? <span className="text-fg-2">Draft function</span> : null}
      </p>
      {result.summary === undefined ? null : (
        <p className="text-pretty wrap-anywhere">{result.summary}</p>
      )}
      {result.warnings.map((warning) => (
        <p key={warning} className="text-label text-pretty wrap-anywhere text-fg-2">
          {warning}
        </p>
      ))}
      <More label="How this was worked out">
        <Worked result={result} />
      </More>
    </section>
  );
}
