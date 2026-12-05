// dimension.draft, its kind of the draft.* commands, which publish it, dimension.get, and
// dimension.remove (concept/metrics.md#changing-the-model). Admins,
// developers, and Dipper's support account add a dimension to a cube the model already has, over
// one column of the cube's dbt mart. It goes the way a new metric does: a shared draft, a check
// Cube runs from a draft the live model never holds, and a publish that commits like any other.
import { dimensionDraftSummary } from "../dimensions/summary.ts";
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { DimensionDraft, DimensionDraftBody, KeptDimensionDraft } from "../dimensions/draft.ts";
import { DimensionDetails, getDimension } from "../dimensions/get.ts";
import { planDimension } from "../dimensions/plan.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { removeMember } from "../metrics/remove.ts";
import { draftCommands, draftShapes } from "./model-drafts.ts";
import { FOR_AUTHORS } from "./roles.ts";
import { MEMBER_NAME } from "../metrics/names.ts";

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
    plan: planDimension,
    check: (plan) => ({ dimensions: [plan.name], limit: 1 }),
  },
  Drafted,
  Named,
  Kept: KeptDimensionDraft,
  drafted: ({ version, ...definition }) => ({ definition, expected: version }),
});

export const dimensionRemove: Command = defineCommand({
  name: "dimension.remove",
  description:
    "Removes a dimension from its cube in the model, whether Dipper added it or a person wrote it there, and commits the change as the person. Developers and Dipper's support account only. Only while nothing uses it: it is refused, naming what uses it, when an app, a hub, a skill, an alert, a draft, or a metric does. The cube's key and the date its metrics are counted by are never removed. Cube must run the cube without it first; if it can't, nothing is removed. To change one instead, draft it again under the same name with dimension.draft.",
  input: Named,
  output: Type.Object({
    name: Type.String({ description: "Its name in queries, such as orders.channel." }),
    title: Type.String(),
    file: Type.String({ description: "The cube file in the client repo that held it." }),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ dimension }, context) => ({
    result: await removeMember(context, dimension, { noun: "dimension", list: "dimensions" }),
  }),
});

export const dimensionGet: Command = defineCommand({
  name: "dimension.get",
  description:
    "Returns one dimension as the model has it: its title, description, the SQL it reads, its type, whether it is flagged as customer details, whether it is the cube's key or the date the cube's metrics are counted by, the groups that see it, and what uses it. Developers and Dipper's support account only. Read it before changing a dimension: a change is drafted whole with dimension.draft under the same name, so what the draft leaves out is taken off.",
  input: Named,
  output: DimensionDetails,
  effects: "read",
  ...FOR_AUTHORS,
  run: async ({ dimension }, context) => ({ result: await getDimension(context, dimension) }),
});
