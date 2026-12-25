// How a metric is worked out, under what it means on the Data page's Columns: its aggregation,
// the SQL it reads, the rows it counts, and any rolling window, as the Cube model says them.
import type { Calculation } from "@dipper/core/browser";
import type { ReactNode } from "react";

/** Each aggregation in words, as the start of "Sum of order_value". */
const AGGREGATIONS: Readonly<Record<string, string>> = {
  count: "Count of",
  count_distinct: "Count of distinct",
  count_distinct_approx: "About the count of distinct",
  sum: "Sum of",
  avg: "Average of",
  min: "Smallest",
  max: "Largest",
  running_total: "Running total of",
  number: "Calculated as",
};

/** Such as "Sum of" or "Count of rows", the words before the SQL. */
function aggregationText({ aggregation, sql }: Calculation): string {
  if (sql === undefined && aggregation === "count") {
    return "Count of rows";
  }
  return AGGREGATIONS[aggregation] ?? aggregation;
}

const CODE = "rounded-chip bg-hover px-1 py-px font-mono text-caption break-words text-foreground";
// SQL too long for the line it starts on gets lines of its own, and breaks between words: an
// identifier splits only when it alone is wider than the list.
const CODE_BLOCK =
  "mt-1 block rounded-chip bg-hover px-2 py-1.5 font-mono text-caption leading-[1.55] wrap-break-word whitespace-pre-wrap text-foreground";
const LONG = 32;

/** The SQL after its words, on the same line when short and in a block of its own when long. */
function Sql({ sql }: { sql: string }): ReactNode {
  return sql.length > LONG ? (
    <dd>
      <code className={CODE_BLOCK}>{sql}</code>
    </dd>
  ) : (
    <>
      {" "}
      <dd className="inline">
        <code className={CODE}>{sql}</code>
      </dd>
    </>
  );
}

export function CalculationLines({ calculation }: { calculation: Calculation }): ReactNode {
  const { sql, filters = [], rollingWindow } = calculation;
  return (
    <dl aria-label="How it is worked out" className="flex flex-col gap-1.5 text-caption text-fg-3">
      <div>
        <dt className="inline">{aggregationText(calculation)}</dt>
        {sql === undefined ? null : <Sql sql={sql} />}
      </div>
      {filters.map((filter) => (
        <div key={filter}>
          <dt className="inline">Where</dt>
          <Sql sql={filter} />
        </div>
      ))}
      {rollingWindow === undefined ? null : (
        <div>
          <dt className="inline">Rolling window:</dt> <dd className="inline">{rollingWindow}</dd>
        </div>
      )}
    </dl>
  );
}
