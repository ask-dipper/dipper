// A number the agent quoted from a query (concept/chat.md#numbers): its words, with a
// card that says which metric it is, the row it is from, the query, and the "as of" time. A tag
// whose words aren't the stored value, or that points at nothing, shows as its words alone.
import { saysQuoted } from "@dipper/core/browser";
import type { SayOf } from "@dipper/wording";
import { createContext, useContext, type ReactNode } from "react";
import { AsOfTime } from "../components/as-of-time.tsx";
import { columnLabel, formatCell } from "../data/format.ts";
import { PLAIN_LOOK, useAnswerTools } from "./answer-tools.ts";
import { TagCard, useMetrics } from "../components/metric-card.tsx";
import { NUMBER_WORDS } from "./metric-tag.tsx";
import { quotedAt, splitsOf, type Queries, type Quoted } from "./numbers.ts";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

const NONE: Queries = new Map();
const QueriesContext = createContext<Queries>(NONE);

/** Hands an answer's number tags the conversation's saved query results. */
export const QueriesProvider = QueriesContext.Provider;

/** The row's place in its query: "Sales channel: Online store", or that the query has one row. */
function rowLine({ query, row }: Quoted, say: SayOf<typeof CHAT>): string {
  const splits = splitsOf(query.columns);
  if (splits.length === 0) {
    return say("onlyRow");
  }
  return splits
    .map((column) => `${columnLabel(column)}: ${formatCell(row[column.name], column)}`)
    .join(" · ");
}

/** The query in words: what it measures, and what it splits by. */
function queryLine({ query }: Quoted): string {
  const splits = splitsOf(query.columns);
  const measures = query.columns.filter((column) => !splits.includes(column));
  const measured = measures.map(columnLabel).join(", ");
  return splits.length === 0 ? measured : `${measured} by ${splits.map(columnLabel).join(", ")}`;
}

function NumberCard({ quoted }: { readonly quoted: Quoted }): ReactNode {
  const say = useWording(CHAT);
  const { look } = useAnswerTools();
  const metric = useMetrics().get(quoted.column.name);
  const { timezone } = look.state === "loaded" ? look.value : PLAIN_LOOK;
  const { asOf } = quoted.query;
  return (
    <div className="flex flex-col gap-1.5 text-label wrap-anywhere">
      <p className="font-medium text-foreground">
        {metric?.title ?? columnLabel(quoted.column)}
        <span className="ml-1.5 font-normal text-fg-2 tabular-nums">
          {formatCell(quoted.value, quoted.column)}
        </span>
      </p>
      {metric?.description === undefined ? null : (
        <p className="line-clamp-3 text-fg-2">{metric.description}</p>
      )}
      <p className="text-fg-2">{rowLine(quoted, say)}</p>
      <p className="text-caption text-fg-3">
        {say("query")}: {queryLine(quoted)}
        {asOf === null ? null : (
          <>
            {" · "}
            <AsOfTime asOf={asOf} timezone={timezone} />
          </>
        )}
      </p>
    </div>
  );
}

interface NumberTagProps {
  /** Where the number is: the result's name, the row, and the field. */
  readonly at?: unknown;
  /** The words the agent wrote for it. */
  readonly says?: unknown;
  readonly children?: ReactNode;
}

export function NumberTag({ at, says: words, children }: NumberTagProps): ReactNode {
  const queries = useContext(QueriesContext);
  const quoted = typeof at === "string" ? quotedAt(queries, at) : undefined;
  if (quoted === undefined || typeof words !== "string" || !saysQuoted(words, quoted)) {
    return children;
  }
  const button = (
    <button type="button" data-quoted={at} className={NUMBER_WORDS}>
      {children}
    </button>
  );
  return (
    <TagCard words={button}>
      <NumberCard quoted={quoted} />
    </TagCard>
  );
}
