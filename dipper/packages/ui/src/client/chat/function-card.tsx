// What a function worked out (concept/functions.md#result): its summary and warnings, with its other
// values and its tables behind "How this was worked out" for whoever wants them.
import {
  CUSTOM_CALCULATION,
  LATER_STEPS,
  nameInWords,
  type DatasetResult,
  type FunctionResult,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { More } from "../components/more.tsx";
import { DataTable } from "../components/data-table.tsx";
import { counted, formatNumber } from "../data/format.ts";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

type Table = FunctionResult["tables"][string];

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
              <dt className="min-w-0 wrap-anywhere">{nameInWords(name)}</dt>
              <dd className="min-w-0 wrap-anywhere text-foreground">{shown(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {Object.entries(result.tables).map(([name, table]) =>
        table.rows.length === 0 ? null : (
          <figure key={name} className="flex min-w-0 flex-col gap-1">
            <figcaption>{nameInWords(name)}</figcaption>
            <div className="h-64">
              <DataTable result={datasetOf(table)} />
            </div>
            {table.truncated ? (
              <p className="text-caption">
                Shows {counted(table.rows.length, "row")}. The rest were left out.
              </p>
            ) : null}
          </figure>
        ),
      )}
    </div>
  );
}

/** What it would change in other tools. Dipper writes each line from the request itself. */
function WouldChange({
  changes: { requests, waits },
}: {
  readonly changes: NonNullable<FunctionResult["changes"]>;
}): ReactNode {
  const count = requests.length;
  return count === 0 ? (
    <p className="text-label text-fg-2">It would change nothing in other tools now.</p>
  ) : (
    <div className="flex min-w-0 flex-col gap-1 text-label">
      <p className="text-fg-2">
        It would make {count === 1 ? "this change" : `these ${String(count)} changes`}. Nothing has
        been sent.
      </p>
      <ol className="flex max-h-64 list-inside list-decimal flex-col gap-0.5 overflow-y-auto rounded-control bg-sunken p-2 font-mono text-caption">
        {requests.map((request, index) => (
          <li key={`${String(index)} ${request}`} className="wrap-anywhere">
            {request}
          </li>
        ))}
      </ol>
      {waits === true ? <p className="text-fg-2">{LATER_STEPS}</p> : null}
    </div>
  );
}

export function FunctionCard({ result }: { readonly result: FunctionResult }): ReactNode {
  const say = useWording(CHAT);
  return (
    <section
      aria-label={say("functionResult")}
      className="flex min-w-0 flex-col gap-2 rounded-card border bg-background p-3 text-body"
    >
      <p className="flex flex-wrap items-center gap-2 text-caption">
        <span title={result.function} className="rounded-chip bg-sunken px-2 py-1 font-medium">
          {CUSTOM_CALCULATION}
        </span>
        {result.draft === true ? <span className="text-fg-2">{say("draftFunction")}</span> : null}
      </p>
      {result.summary === undefined ? null : (
        <p className="text-pretty wrap-anywhere">{result.summary}</p>
      )}
      {result.warnings.map((warning) => (
        <p key={warning} className="text-label text-pretty wrap-anywhere text-fg-2">
          {warning}
        </p>
      ))}
      {result.changes === undefined ? null : <WouldChange changes={result.changes} />}
      <More label="How this was worked out">
        <Worked result={result} />
      </More>
    </section>
  );
}
