// metric.draft, and the metric kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#adding-a-metric). A new metric's draft is kept by the name the metric would
// have and shared by everyone who may add metrics: developers and Dipper's support account. An
// editor with the warehouse scope drafts their own, for a developer to publish. A draft changes
// nothing anyone queries, so it saves with no approval. Publishing has Cube run the metric first.
import { metricDraftSummary } from "../metrics/summary.ts";
import Type from "typebox";
import { Value } from "typebox/value";
import { seesDraft } from "../drafts/authored.ts";
import { missingDraft, PREVIEWED, readDraft } from "../drafts/versioned.ts";
import { MetricDraft, MetricDraftBody } from "../metrics/draft.ts";
import { previewMetric } from "../metrics/preview.ts";
import { MetricPreviewResult, MOST_COMPARED } from "../model/metric-preview-result.ts";
import { METRIC_DRAFTS } from "../metrics/stored.ts";
import { draftShapes, type DraftStep } from "../drafts/kind.ts";
import { MEMBERS, planOptionsWithDrafts } from "./model-batch.ts";
import { draftCommands, MetricName } from "./model-drafts.ts";
import { draftsMetrics } from "./roles.ts";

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
    const kept = await readDraft(METRIC_DRAFTS, context, name);
    if (!seesDraft(context, kept)) {
      throw missingDraft(METRIC_DRAFTS, name);
    }
    const { definition, version } = kept;
    return {
      ...(await previewMetric(context, definition, compare, planOptionsWithDrafts(context))),
      version,
    };
  },
};

export const { draft: metricDraft, kept: metricKept } = draftCommands({
  approval: { guidance: PREVIEWED, summary: metricDraftSummary },
  batchable: "cube",
  drafters: draftsMetrics,
  sees: seesDraft,
  drafting:
    "Checks a new metric for a cube the model already has and saves it as that metric's draft, replacing the draft it had. Returns it as publishing would write it, with the groups that would see it and the draft's new version. Developers and Dipper's support account share the drafts. An editor with the warehouse scope drafts their own, and a developer publishes it. It refuses SQL that reads anything but the cube's own columns and the metrics of the cubes it joins, and saves nothing it refuses. Under the name of a metric the model already has, made in Dipper or written by hand, the draft changes that metric when published, and uses lists the apps, routines, and the rest that would show the change: tell the person what they are; a metric's name never changes, so name it to change its title. It doesn't run the metric: draft.preview does, and draft.publish adds it to the model.",
  written: "The measure as the cube file will hold it, in YAML.",
  publishing: MEMBERS.metric.publishing,
  ...draftShapes(
    { metric: MetricName },
    { draft: MetricDraft.properties, body: MetricDraftBody.properties },
  ),
  preview: metricPreview,
  drafted: ({ version, ...definition }) => ({ definition, expected: version }),
});
