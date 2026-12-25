// A conversation's history without the query rows its page never shows. The chat reads a saved row
// only to check a number the agent quoted from it (concept/chat.md#numbers), yet a query may keep
// hundreds of them, which made a long conversation slow to send, check, and open.
import type { HistoryItem, SavedQuery } from "./conversation-schema.ts";
import { VALUE_TAG } from "./number-tags.ts";

/** The rows the agent's words point into, by the name of their query. */
function quotedIn(history: readonly HistoryItem[]): ReadonlyMap<string, ReadonlySet<number>> {
  const quoted = new Map<string, Set<number>>();
  for (const item of history) {
    if (item.type !== "agent") {
      continue;
    }
    for (const [, , at = ""] of item.text.matchAll(VALUE_TAG)) {
      const [name = "", row = ""] = at.split("/");
      const rows = quoted.get(name) ?? new Set();
      quoted.set(name, rows.add(Number(row)));
    }
  }
  return quoted;
}

/** Each quoted row at its own place, since tags count rows from the first. The others are empty. */
function onlyRows(query: SavedQuery, quoted: ReadonlySet<number> = new Set()): SavedQuery {
  const end = query.rows.findLastIndex((_row, index) => quoted.has(index)) + 1;
  return {
    ...query,
    rows: query.rows.slice(0, end).map((row, index) => (quoted.has(index) ? row : {})),
  };
}

/** Whether a new reply begins after the item: a message, answers, or Dipper's own line. */
const beginsReply = ({ type }: HistoryItem): boolean =>
  type === "person" || type === "answers" || type === "dipper";

/**
 * The history with only the query rows its answers quote. The last reply keeps all of its rows,
 * since the agent may still be writing it, and what it says next most often quotes them.
 */
export function withQuotedRows(history: readonly HistoryItem[]): HistoryItem[] {
  const quoted = quotedIn(history);
  const last = history.findLastIndex(beginsReply);
  return history.map((item, index) => {
    if (index > last || item.type !== "tool_result") {
      return item;
    }
    const { query, shown } = item;
    return {
      ...item,
      ...(query === undefined ? {} : { query: onlyRows(query, quoted.get(query.name)) }),
      ...(shown === undefined
        ? {}
        : { shown: shown.map((each) => onlyRows(each, quoted.get(each.name))) }),
    };
  });
}
