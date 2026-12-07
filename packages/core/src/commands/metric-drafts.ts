// metric.draft, and the metric kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#adding-a-metric). A new metric's draft is kept by the name the metric would
// have and shared by everyone who may add metrics: developers and Dipper's support account. A
// draft changes nothing anyone queries, so it saves with no approval. Publishing has Cube run the
// metric first.
import { metricDraftSummary } from "../metrics/summary.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { ReadVersion } from "../drafts/schemas.ts";
import { PREVIEWED, readDraft } from "../drafts/versioned.ts";
import { MetricDraft, MetricDraftBody } from "../metrics/draft.ts";
import { previewMetric } from "../metrics/preview.ts";
import { MetricPreviewResult, MOST_COMPARED } from "../metrics/preview-result.ts";
import { METRIC_DRAFTS } from "../metrics/stored.ts";
import type { DraftStep } from "../drafts/kind.ts";
import { planMetricWithDrafts, planOptionsWithDrafts } from "./model-batch.ts";
import { draftCommands, MetricName } from "./model-drafts.ts";

const CompareMetrics = Type.Array(MetricName, {
  maxItems: MOST_COMPARED,
  description:
    "A metric's only: the existing metrics to show beside it, such as orders.count. Left out, Dipper picks the nearest: those its calculation names, else those of its cube that aggregate the same column the same way, else its cube's first metric.",
});

const metricPreview: DraftStep = {
  output: MetricPreviewResult,
  extraInput: { compare: Type.Optional(CompareMetrics) },
  run: async ({ name, extra }, context) => {
    const raw = extra?.["compare"];
    const compare = Value.Check(CompareMetrics, raw) ? raw : undefined;
    const { definition, version } = await readDraft(METRIC_DRAFTS, context, name);
    return {
      ...(await previewMetric(context, definition, compare, planOptionsWithDrafts(context))),
      version,
    };
  },
};

export const { draft: metricDraft, kept: metricKept } = draftCommands({
  approval: { guidance: PREVIEWED, summary: metricDraftSummary },
  batchable: "cube",
  drafting:
    "Checks a new metric for a cube the model already has and saves it as that metric's draft, replacing the draft it had. Returns it as publishing would write it, with the groups that would see it and the draft's new version. Developers and Dipper's support account only, who all share the drafts. It refuses SQL that reads anything but the cube's own columns and the metrics of the cubes it joins, and saves nothing it refuses. Under the name of a metric the model already has, made in Dipper or written by hand, the draft changes that metric when published, and uses lists the apps, alerts, and the rest that would show the change: tell the person what they are; a metric's name never changes, so name it to change its title. It doesn't run the metric: draft.preview does, and draft.publish adds it to the model.",
  written: "The measure as the cube file will hold it, in YAML.",
  // Cube runs the metric itself, for one row.
  publishing: {
    drafts: METRIC_DRAFTS,
    plan: planMetricWithDrafts,
    check: ({ name }) => ({ measures: [name], limit: 1 }),
  },
  Drafted: Type.Object(
    { ...MetricDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  Named: Type.Object({ metric: MetricName }, { additionalProperties: false }),
  preview: metricPreview,
  Kept: Type.Object({ ...MetricDraftBody.properties, version: Type.Integer() }),
  drafted: ({ version, ...definition }) => ({ definition, expected: version }),
});
