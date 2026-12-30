// Pure inline metric token parser and resolver for slide text elements (concept/slides.md#elements).
// Syntax: {{dataset.field}} — resolves against the first row of the named dataset.

export interface MetricTokenRef {
  readonly raw: string;
  readonly dataset: string;
  readonly field: string;
}

export type ResolvedTextSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "metric";
      readonly raw: string;
      readonly dataset: string;
      readonly field: string;
      readonly value: string | undefined;
      readonly missing: boolean;
    };

export interface TokenDatasetLookup {
  readonly rows: readonly Readonly<Record<string, string | number>>[];
}

const TOKEN_RE = /\{\{\s*([a-z][a-z0-9_]*)\.([A-Za-z0-9_ .-]+?)\s*\}\}/g;

/** Extracts all {{dataset.field}} token references from a text string. */
export function extractMetricTokens(content: string): MetricTokenRef[] {
  const refs: MetricTokenRef[] = [];
  for (const match of content.matchAll(TOKEN_RE)) {
    const dataset = match[1];
    const field = match[2]?.trim();
    if (dataset !== undefined && field !== undefined && field !== "") {
      refs.push({ raw: match[0], dataset, field });
    }
  }
  return refs;
}

/** Splits text into plain spans and resolved inline metric tokens. */
export function resolveMetricSegments(
  content: string,
  datasets: Readonly<Record<string, TokenDatasetLookup>>,
): ResolvedTextSegment[] {
  const segments: ResolvedTextSegment[] = [];
  let cursor = 0;
  for (const match of content.matchAll(TOKEN_RE)) {
    const index = match.index;
    if (index > cursor) {
      segments.push({ kind: "text", text: content.slice(cursor, index) });
    }
    const dataset = match[1] ?? "";
    const field = (match[2] ?? "").trim();
    const firstRow = datasets[dataset]?.rows[0];
    const rawValue = firstRow === undefined ? undefined : firstRow[field];
    const value = rawValue === undefined ? undefined : String(rawValue);
    segments.push({
      kind: "metric",
      raw: match[0],
      dataset,
      field,
      value,
      missing: value === undefined,
    });
    cursor = index + match[0].length;
  }
  if (cursor < content.length) {
    segments.push({ kind: "text", text: content.slice(cursor) });
  }
  return segments;
}
