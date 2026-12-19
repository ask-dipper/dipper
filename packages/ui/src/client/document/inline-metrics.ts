// Inline live metric tokens (`{{metric:<dataset>:<measure>}}`) for Document apps: shared parsing
// from @dipper/core/browser, dataset/input planning, and governed value formatting.
import {
  formatMetricToken,
  inlineMetricDatasets,
  parseMetricToken,
  splitInlineMetricParts,
  type App,
  type AppOp,
  type DatasetResult,
  type InlineMetricRef,
  type Metric,
} from "@dipper/core/browser";
import { columnLabel, formatCell } from "../data/format.ts";
import type { Load } from "../data/load.ts";

export {
  formatMetricToken,
  inlineMetricDatasets,
  parseMetricToken,
  splitInlineMetricParts,
  type InlineMetricRef,
};

export interface ResolvedInlineMetric {
  readonly text: string;
  readonly label: string;
  readonly dates: string | undefined;
  readonly title: string;
  readonly state: "loading" | "loaded" | "restricted" | "error";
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
