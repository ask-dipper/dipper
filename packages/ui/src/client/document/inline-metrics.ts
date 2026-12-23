// Inline live metric tokens (`{{metric:<dataset>:<measure>}}`) for Document apps: shared parsing
// from @dipper/core/browser, and governed value formatting.
import {
  formatMetricToken,
  inlineMetricDatasets,
  parseMetricToken,
  splitInlineMetricParts,
  type DatasetResult,
  type InlineMetricRef,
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

/** A metric picked for a block's text, as document.metric.insert takes it. */
export interface MetricInsert {
  readonly metric: string;
  /** The block's whole text, with METRIC_SLOT where the value goes. */
  readonly text: string;
  /** Whether the document gains a dataset or a date input for it. */
  readonly addsData: boolean;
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
