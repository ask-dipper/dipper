// dimension.draft and its kind of the draft.* commands, which publish it
// (concept/metrics.md#changing-the-model). Admins,
// developers, and Dipper's support account add a dimension to a cube the model already has, over
// one column of the cube's dbt mart. It goes the way a new metric does: a shared draft, a check
// Cube runs from a draft the live model never holds, and a publish that commits like any other.
import { dimensionDraftSummary } from "../dimensions/summary.ts";
import Type from "typebox";
import { DimensionDraft, DimensionDraftBody, KeptDimensionDraft } from "../dimensions/draft.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { draftShapes } from "../drafts/kind.ts";
import { planDimensionWithDrafts } from "./model-batch.ts";
import { draftCommands } from "./model-drafts.ts";
import { MEMBER_NAME } from "../model/names.ts";

const DimensionName = Type.String({
  pattern: MEMBER_NAME,
  description: "The dimension's name in queries, such as orders.channel.",
});

const { Drafted, Named } = draftShapes(
  { dimension: DimensionName },
  { draft: DimensionDraft.properties, body: DimensionDraftBody.properties },
);

export const { draft: dimensionDraft, kept: dimensionKept } = draftCommands({
  approval: {
    guidance:
      "Tell the person what the draft changes and what uses it, then run draft.publish with the version dimension.draft returned.",
    summary: dimensionDraftSummary,
  },
  batchable: "cube",
  unpreviewed: "draft.get shows it, and draft.publish has Cube run it first",
  drafting:
    "Checks a new dimension, what metrics are split and filtered by, for a cube the model already has, and saves it as that dimension's draft, replacing the draft it had. Returns it as publishing would write it, with the groups that would see it and the draft's new version. Developers and Dipper's support account only, who all share the drafts. It reads one column of the cube's dbt mart, which the dbt project's YAML must describe: read the mart with mart.get first. For a cube with SQL of its own written by hand, that is the mart cube.change named with mart. A group never sees a column here that the cube, or another cube on the mart, hides from it, and a column flagged as customer details stays flagged unless the draft says pii false for a dimension the cube already has: that takes its flag off, which shows it to everyone who sees the dimension and is said in warnings, and is refused while dbt flags the column. Under the name of a dimension the cube already has, made in Dipper or written by hand, the draft changes that dimension when published, and uses lists the apps, metrics, and the rest that would show the change. It doesn't run the dimension: draft.publish has Cube run it, then adds it to the model.",
  written: "The dimension as the cube file will hold it, in YAML.",
  publishing: {
    drafts: DIMENSION_DRAFTS,
    plan: planDimensionWithDrafts,
    check: (plan) => ({ dimensions: [plan.name], limit: 1 }),
  },
  Drafted,
  Named,
  Kept: KeptDimensionDraft,
  drafted: ({ version, ...definition }) => ({ definition, expected: version }),
});
