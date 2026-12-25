// Plans the date range input and the dataset behind a metric's live value in a document's text
// (concept/documents.md#adding-data), reusing the ones the document has.
import { formatMetricToken, type App, type AppOp } from "@dipper/contracts";
import type { Metric } from "../../model/metric-result.ts";
import { freeName } from "../rename-inputs.ts";

function datasetNameOf(measure: string): string {
  const cleaned = measure
    .toLowerCase()
    .replaceAll(/[^a-z0-9_]/g, "_")
    .replaceAll(/_+/g, "_")
    .replaceAll(/^_+|_+$/g, "");
  return `metric_${cleaned || "value"}`.slice(0, 56);
}

const firstDateInput = (app: App): string | undefined =>
  Object.entries(app.inputs ?? {}).find(([, input]) => input.type === "date_range")?.[0];

export interface InlineMetricInsertPlan {
  /** What the document's text holds where the value shows. */
  readonly token: string;
  readonly dataset: string;
  /** The `input.add` and `dataset.add` ops the value needs first. */
  readonly ops: readonly AppOp[];
}

/** Plans what a live value of the metric needs in `app`. */
export function planInlineMetric(
  app: App,
  metric: Pick<Metric, "name" | "date">,
): InlineMetricInsertPlan {
  const ops: AppOp[] = [];
  let dateInput = firstDateInput(app);
  if (metric.date !== undefined && dateInput === undefined) {
    dateInput = freeName("dates", new Set(Object.keys(app.inputs ?? {})));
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
  const definition =
    metric.date !== undefined && dateInput !== undefined
      ? {
          measures: [metric.name],
          timeDimension: { dimension: metric.date, dateRange: `$${dateInput}` },
        }
      : { measures: [metric.name] };
  const datasets = app.datasets ?? {};
  const same = JSON.stringify(definition);
  const existing = Object.entries(datasets).find(([, each]) => JSON.stringify(each) === same);
  if (existing !== undefined) {
    return { token: formatMetricToken(existing[0], metric.name), dataset: existing[0], ops };
  }
  const dataset = freeName(datasetNameOf(metric.name), new Set(Object.keys(datasets)));
  ops.push({ op: "dataset.add", name: dataset, dataset: definition });
  return { token: formatMetricToken(dataset, metric.name), dataset, ops };
}
