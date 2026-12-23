// Numbers the agent quotes from a query (concept/chat.md#numbers): each is tagged with where it is
// in the conversation's saved results, such as [$41,200](value:q3f9a1/0/sales.net_revenue). A tag
// is kept only when its words are the stored value, allowing for display rounding, and without
// its sign for a measure stored as a negative amount.
import { saysQuoted, type Column } from "@dipper/core/browser";
import type { ChatView } from "./state.ts";
import type { SavedQuery } from "@dipper/agent/browser";

export { saysQuoted };

/** The conversation's saved query results, by name. */
export type Queries = ReadonlyMap<string, SavedQuery>;

export function queriesOf(view: Pick<ChatView, "history" | "live">): Queries {
  const saved = [
    ...view.history.flatMap((item) =>
      item.type === "tool_result" ? [item.query, ...(item.shown ?? [])] : [],
    ),
    ...view.live.flatMap((segment) =>
      segment.kind === "tool" ? [segment.query, ...(segment.shown ?? [])] : [],
    ),
  ];
  return new Map(saved.flatMap((query) => (query === undefined ? [] : [[query.name, query]])));
}

/** A stored number, with the column and row it is in. */
export interface Quoted {
  readonly query: SavedQuery;
  readonly column: Column;
  readonly row: SavedQuery["rows"][number];
  readonly value: number;
}

/** The number a tag points at, as "result/row/field". Undefined when nothing is there. */
export function quotedAt(queries: Queries, at: string): Quoted | undefined {
  const [name = "", index = "", field = ""] = at.split("/");
  const query = queries.get(name);
  if (query === undefined) {
    return undefined;
  }
  const row = query.rows[Number(index)];
  const column = query.columns.find((each) => each.name === field);
  const value = row?.[field];
  if (row === undefined || column === undefined || typeof value !== "number") {
    return undefined;
  }
  return { query, column, row, value };
}

const isMeasure = (column: Column): boolean => column.aggType !== undefined;

/** The columns a row is split by: every one that isn't a measure. */
export const splitsOf = (columns: readonly Column[]): Column[] =>
  columns.filter((column) => !isMeasure(column));
