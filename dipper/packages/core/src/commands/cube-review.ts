// cube.review, and its kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#column-facts): developers and Dipper's support account record what is known of
// a cube's columns, so a cube with SQL of its own, or on a warehouse with no dbt project, gets the
// same privacy checks and joins as one dbt describes. It goes the way who sees a cube does: a shared
// draft, a check Cube runs from a draft the live model never holds, and a publish that commits as
// the person. Dipper always asks before the publish.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import {
  ReviewChange,
  ReviewDraft,
  ReviewDraftBody,
  ReviewPreviewResult,
} from "../cubes/review-draft.ts";
import { countReview, planReview, repeatedIn, type ReviewPlan } from "../cubes/review.ts";
import { REVIEW_DRAFTS } from "../cubes/stored.ts";
import { reviewDraftSummary } from "../cubes/summary.ts";
import { draftShapes, keptKind, type KeptKind } from "../drafts/kind.ts";
import { Version } from "../drafts/schemas.ts";
import { readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { publishChecked } from "../model/publish.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const { Drafted, Named, Kept } = draftShapes(
  { cube: ReviewDraft.properties.cube },
  { draft: ReviewDraft.properties, body: ReviewDraftBody.properties },
);

/** The change as a command tells it, without the file's text and the query that checks it. */
const toldOf = ({ name, file, columns, warnings }: ReviewPlan) => ({
  name,
  file,
  columns,
  warnings,
});

export const cubeReview: Command = defineCommand({
  name: "cube.review",
  description: `Records what is known of an existing cube's columns, and saves it as that cube's draft, replacing the draft it had: whether each is personal data, and, where the person knows them, its type, whether it is unique, and the cube column it points at. ${ONLY} They share the drafts. Works on every cube, with SQL of its own or without dbt too. A metric, segment, dimension, or geography join that reads a column nobody has described or reviewed is refused until it is recorded here. Ask the person whether each column holds personal details: never guess pii from its name. dbt's own facts stay: a review can mark a column personal, never lift a flag dbt sets. It changes only the cube's meta. Returns each column as it will be recorded, what was recorded before, warnings, and the draft's new version. Nothing is published: draft.preview has Cube count each column, and draft.publish, which refuses a unique column that repeats, writes it.`,
  input: Drafted,
  output: Type.Object({ ...ReviewChange.properties, version: Version }),
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  example: { cube: "orders", columns: [{ name: "shipping_zip", pii: true }] },
  run: async ({ version: expected, ...definition }, context) => {
    const plan = await planReview(context, definition);
    const version = await saveDraft(REVIEW_DRAFTS, context, { definition, expected });
    return { result: { ...toldOf(plan), version } };
  },
});

/** What is known of a cube's columns, as the draft.* commands take it. */
export const cubeReviewKept: KeptKind = {
  ...keptKind({
    approval: {
      guidance:
        "Tell the person which columns are marked as personal data and which aren't, and every warning, then run draft.publish with the version cube.review returned.",
      summary: reviewDraftSummary,
    },
    drafts: REVIEW_DRAFTS,
    key: "cube",
    singular: "review of a cube's columns",
    plural: "reviews of cubes' columns",
    Named,
    Kept,
    listed: {
      fields: { columns: Type.Array(Type.String()) },
      of: ({ columns }) => ({ columns: columns.map(({ name }) => name) }),
    },
  }),
  preview: {
    output: ReviewPreviewResult,
    run: async ({ name }, context) => {
      const kept = await readDraft(REVIEW_DRAFTS, context, name);
      const plan = await planReview(context, kept.definition);
      const counted = await countReview(context, plan);
      const told = toldOf(plan);
      return {
        ...told,
        warnings: [...repeatedIn(counted, plan.name), ...told.warnings],
        ...counted,
        version: kept.version,
      };
    },
  },
  publish: {
    output: ReviewChange,
    run: async ({ name, version }, context) =>
      publishChecked(
        context,
        REVIEW_DRAFTS,
        { name, version },
        {
          plan: planReview,
          first: async (planned) => {
            const repeated = repeatedIn(await countReview(context, planned), planned.name);
            if (repeated.length > 0) {
              throw new CommandError("conflict", repeated.join(" "));
            }
          },
          check: ({ check: query, name: what }) => query && { what, query },
          commit: (planned) => ({
            message: `Review the columns of cube "${name}"`,
            result: toldOf(planned),
          }),
        },
      ),
  },
};
