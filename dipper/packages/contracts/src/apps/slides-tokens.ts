// Inline metric tokens in a slide's text (concept/slides.md#elements): {{dataset.field}} is the
// field in the dataset's first row, written in its metric's format as a KPI writes it.
import { formatCell } from "./format.ts";
import type { DatasetResult } from "./result.ts";
import type { Slides } from "./slides.ts";

interface MetricTokenRef {
  readonly raw: string;
  readonly dataset: string;
  readonly field: string;
}

export type ResolvedTextSegment =
  | { readonly kind: "text"; readonly text: string }
  | (MetricTokenRef & {
      readonly kind: "metric";
      /** As it is written, or undefined while its dataset has no such column or no rows. */
      readonly value: string | undefined;
    });

/** What a deck draws from: each dataset it could read, as the person may see it. */
export type SlideResults = Readonly<Record<string, DatasetResult>>;

const TOKEN_RE = /\{\{\s*([a-z][a-z0-9_]*)\.([A-Za-z0-9_ .-]+?)\s*\}\}/g;

const refOf = (match: RegExpExecArray): MetricTokenRef => ({
  raw: match[0],
  dataset: match[1] ?? "",
  field: match[2] ?? "",
});

/** Every token in the text. */
export const extractMetricTokens = (content: string): MetricTokenRef[] =>
  [...content.matchAll(TOKEN_RE)].map(refOf);

/** The text with "…" in place of each token whose dataset isn't one of these. */
export const markMissingTokens = (content: string, datasets: readonly string[]): string =>
  content.replaceAll(TOKEN_RE, (raw: string, dataset: string) =>
    datasets.includes(dataset) ? raw : "…",
  );

/** The datasets the deck's texts name, each once. */
export const tokenDatasets = (deck: Slides): string[] => [
  ...new Set(
    deck.slides.flatMap(({ elements }) =>
      elements.flatMap((each) =>
        each.kind === "text" ? extractMetricTokens(each.content).map(({ dataset }) => dataset) : [],
      ),
    ),
  ),
];

function tokenValue({ dataset, field }: MetricTokenRef, results: SlideResults): string | undefined {
  const result = Object.hasOwn(results, dataset) ? results[dataset] : undefined;
  const column = result?.columns.find(({ name }) => name === field);
  const row = result?.current.rows[0];
  return column === undefined || row === undefined
    ? undefined
    : formatCell(row[field] ?? null, column);
}

/** Splits text into plain spans and its tokens with their values. */
export function resolveMetricSegments(
  content: string,
  results: SlideResults,
): ResolvedTextSegment[] {
  const segments: ResolvedTextSegment[] = [];
  let cursor = 0;
  for (const match of content.matchAll(TOKEN_RE)) {
    if (match.index > cursor) {
      segments.push({ kind: "text", text: content.slice(cursor, match.index) });
    }
    const ref = refOf(match);
    segments.push({ kind: "metric", ...ref, value: tokenValue(ref, results) });
    cursor = match.index + ref.raw.length;
  }
  if (cursor < content.length) {
    segments.push({ kind: "text", text: content.slice(cursor) });
  }
  return segments;
}
