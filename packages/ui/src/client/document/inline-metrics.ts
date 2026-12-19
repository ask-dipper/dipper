// Inline live metric tokens (`{{metric:<dataset>:<measure>}}`) for Document apps: parsing,
// dataset/input planning, and governed value formatting from DatasetResult loads.
import type { App, AppOp, DatasetResult, DocumentBlock, Metric } from "@dipper/core/browser";
import { columnLabel, formatCell } from "../data/format.ts";
import type { Load } from "../data/load.ts";

export interface InlineMetricRef {
  readonly token: string;
  readonly dataset: string;
  readonly measure: string;
}

export type InlineMetricPart =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "metric"; readonly ref: InlineMetricRef };

export interface ResolvedInlineMetric {
  readonly text: string;
  readonly label: string;
  readonly dates: string | undefined;
  readonly title: string;
  readonly state: "loading" | "loaded" | "restricted" | "error";
}

const TOKEN_SOURCE = "\\{\\{metric:([a-z][a-z0-9_]*):([a-zA-Z0-9_.]+)\\}\\}";
const EXACT_TOKEN_RE = new RegExp(`^${TOKEN_SOURCE}$`);

/** Builds a canonical inline metric token for storage in document block text. */
export function formatMetricToken(dataset: string, measure: string): string {
  return `{{metric:${dataset}:${measure}}}`;
}

/** Parses one `{{metric:dataset:measure}}` token, or returns undefined if malformed. */
export function parseMetricToken(token: string): InlineMetricRef | undefined {
  const match = EXACT_TOKEN_RE.exec(token);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { token, dataset: match[1], measure: match[2] };
}

/** Splits text into alternating prose and inline metric token segments. */
export function splitInlineMetricParts(text: string): InlineMetricPart[] {
  const re = new RegExp(TOKEN_SOURCE, "g");
  const parts: InlineMetricPart[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(re)) {
    const start = match.index;
    const dataset = match[1];
    const measure = match[2];
    if (dataset === undefined || measure === undefined) {
      continue;
    }
    if (start > lastIndex) {
      parts.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    parts.push({ kind: "metric", ref: { token: match[0], dataset, measure } });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return parts;
}

/** Extracts every distinct dataset name referenced by inline metric tokens in a document. */
export function inlineMetricDatasets(blocks: readonly DocumentBlock[]): string[] {
  const names = new Set<string>();
  for (const block of blocks) {
    const text =
      block.type === "component" ? block.aside : "text" in block ? block.text : undefined;
    if (text === undefined || !text.includes("{{metric:")) {
      continue;
    }
    for (const part of splitInlineMetricParts(text)) {
      if (part.kind === "metric") {
        names.add(part.ref.dataset);
      }
    }
  }
  return [...names];
}

function sanitizeDatasetName(measure: string): string {
  const cleaned = measure
    .toLowerCase()
    .replaceAll(/[^a-z0-9_]/g, "_")
    .replaceAll(/_+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return `metric_${cleaned || "value"}`.slice(0, 56);
}

function uniqueDatasetName(base: string, existing: Readonly<Record<string, unknown>>): string {
  if (!Object.hasOwn(existing, base)) {
    return base;
  }
  let n = 2;
  let candidate = `${base}_${String(n)}`;
  while (Object.hasOwn(existing, candidate)) {
    n += 1;
    candidate = `${base}_${String(n)}`;
  }
  return candidate;
}

function firstDateInputName(app: App): string | undefined {
  return Object.entries(app.inputs ?? {}).find(([, input]) => input.type === "date_range")?.[0];
}

export interface InlineMetricInsertPlan {
  readonly token: string;
  readonly dataset: string;
  readonly ops: readonly AppOp[];
}

/**
 * Plans the `input.add` and `dataset.add` ops needed to back a chosen governed metric with a
 * live Cube dataset in `app`, reusing an existing identical dataset and date input when present.
 */
export function planInlineMetric(
  app: App,
  metric: Pick<Metric, "name" | "date">,
): InlineMetricInsertPlan {
  const ops: AppOp[] = [];
  const inputs = app.inputs ?? {};
  const datasets = app.datasets ?? {};
  let dateInput = firstDateInputName(app);

  if (metric.date !== undefined && dateInput === undefined) {
    dateInput = Object.hasOwn(inputs, "dates") ? uniqueDatasetName("dates", inputs) : "dates";
    ops.push({
      op: "input.add",
      name: dateInput,
      input: {
        type: "date_range",
        label: "Dates",
        default: { operator: "in_last", count: 1, unit: "month", completed: true },
      },
    });
  }

  const datasetDef =
    metric.date !== undefined && dateInput !== undefined
      ? {
          measures: [metric.name],
          timeDimension: { dimension: metric.date, dateRange: `$${dateInput}` },
        }
      : { measures: [metric.name] };

  const serialized = JSON.stringify(datasetDef);
  const existing = Object.entries(datasets).find(([, def]) => JSON.stringify(def) === serialized);
  if (existing !== undefined) {
    return { token: formatMetricToken(existing[0], metric.name), dataset: existing[0], ops };
  }
  const dataset = uniqueDatasetName(sanitizeDatasetName(metric.name), datasets);
  ops.push({ op: "dataset.add", name: dataset, dataset: datasetDef });
  return { token: formatMetricToken(dataset, metric.name), dataset, ops };
}

function formatDatesLabel(dates: DatasetResult["current"]["dates"]): string | undefined {
  const period = dates?.periods[0];
  if (period === undefined) {
    return undefined;
  }
  if (period.first !== null && period.last !== null) {
    return period.first === period.last ? period.first : `${period.first} – ${period.last}`;
  }
  return period.first ?? period.last ?? undefined;
}

function resolveLoadedMetric(ref: InlineMetricRef, result: DatasetResult): ResolvedInlineMetric {
  const column = result.columns.find((col) => col.name === ref.measure);
  const raw = result.current.rows[0]?.[ref.measure];
  const label = column !== undefined ? columnLabel(column) : ref.measure;
  const dates = formatDatesLabel(result.current.dates);
  const text = column !== undefined && raw !== undefined ? formatCell(raw, column) : "—";
  const parts = ["Live metric", `${label} (${ref.measure})`];
  if (dates !== undefined) {
    parts.push(dates);
  }
  return { text, label, dates, title: parts.join(" · "), state: "loaded" };
}

/** Resolves an inline metric reference against the document's live dataset results. */
export function resolveInlineMetric(
  ref: InlineMetricRef,
  datasets: ReadonlyMap<string, Load<DatasetResult>>,
): ResolvedInlineMetric {
  const load = datasets.get(ref.dataset);
  if (load === undefined || load.state === "loading") {
    return {
      text: "…",
      label: ref.measure,
      dates: undefined,
      title: `Live metric · Loading ${ref.measure}…`,
      state: "loading",
    };
  }
  if (load.state === "failed") {
    const restricted = load.code === "forbidden";
    return {
      text: restricted ? "Restricted" : "Unavailable",
      label: ref.measure,
      dates: undefined,
      title: load.message,
      state: restricted ? "restricted" : "error",
    };
  }
  return resolveLoadedMetric(ref, load.value);
}
