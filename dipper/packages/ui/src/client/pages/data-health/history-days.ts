// Display the progress and spans of a history load in the History dialog.
import { listed, type HistoryLoad, type HistorySpan } from "@dipper/core/browser";
import { counted, spanWords } from "../../data/format.ts";

/** How much of its days a history load has loaded, as "32%". */
export const percentOf = (run: HistoryLoad): string =>
  `${String(Math.floor((run.loaded / Math.max(1, run.days)) * 100))}%`;

// Words ------------------------------------------------------------------------------------------

/** Spans in words, as "Mar 3 – 9, 2024 and Aug 10 – 16, 2025", naming at most three. */
export function spansWords(spans: readonly HistorySpan[]): string {
  const named = spans.slice(0, 3).map(spanWords);
  const more = spans.length - named.length;
  return listed(more > 0 ? [...named, counted(more, "more gap")] : named);
}
