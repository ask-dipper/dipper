// cube.draft, and the cube kind of the draft.* commands, which preview and publish it
// (concept/metrics.md#adding-a-cube). Developers and Dipper's support account add a cube
// on a dbt mart. Its draft is kept by the name the cube would have and shared by everyone who may
// add cubes. A cube changes what everyone's numbers can be, so it is checked against the dbt
// project and the model's files, then run by Cube from a draft the live model never holds, before
// it commits like a publish.
import { cubeDraftSummary } from "../cubes/summary.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CubeDraft, CubeDraftBody } from "../cubes/draft.ts";
import type { Key } from "../cubes/members.ts";
import { planCube } from "../cubes/plan.ts";
import { joinRepeats, runJoins } from "../cubes/join.ts";
import { lookupRepeats, plannedOf, previewCube } from "../cubes/preview.ts";
import { countKey } from "../cubes/key-count.ts";
import { CubePreviewResult, PlannedCube } from "../model/cube-preview-result.ts";
import { CUBE_DRAFTS } from "../cubes/stored.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { PREVIEWED, readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { ADDED_CALENDAR } from "../cubes/calendar-file.ts";
import { CALENDAR } from "../cube/built-in.ts";
import { ADDED_COVERAGE, withCoverageCube } from "../cubes/coverage-file.ts";
import { compileDraftAhead } from "../model/cube-draft.ts";
import { publishChecked } from "../model/publish.ts";
import { modelKept, type DraftStep, type KeptKind } from "../drafts/kind.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";
import { MODEL_NAME } from "../model/names.ts";

/** A cube's name in queries, which its draft is kept by. */
const CubeName = Type.String({
  pattern: MODEL_NAME,
  description: "The drafted cube's name in queries, such as refunds.",
});

const Named = Type.Object({ cube: CubeName }, { additionalProperties: false });

export const cubeDraft = defineCommand({
  name: "cube.draft",
  description: `Checks a new cube on a dbt mart, a warehouse table or view, or a validated read-only warehouse SELECT, with optional SQL expressions and lookups, and saves it as that cube's draft, replacing the draft it had. Returns the cube's file as publishing would write it, who would see each metric and dimension, and the draft's new version. ${ONLY} For dbt use mart.get and its documented columns. Without dbt, developers use warehouse.catalog first, then give warehouse with reviewed columns and privacy flags, primary_key, and mart (plus table unless warehouse sql supplies a read-only SELECT with CTEs, window functions, or aggregations). Warehouse expressions support multi-column and computed expressions over reviewed columns (non-PII expressions cannot read PII columns). Dipper checks the live schema on draft, preview and publish. To give the cube another mart's columns, such as product fields on order lines, add that mart to lookups. It names the groups that see it, and no group sees a column here that another cube on one of its marts hides from it. It doesn't run the new cube: draft.preview does, and draft.publish adds it to the model.`,
  input: Type.Object(
    { ...CubeDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Type.Object({ ...PlannedCube, version: Version }),
  effects: "write",
  // Nobody queries a draft, and the person sees it before it is published, so the in-app agent
  // saves one without asking.
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, ...draft }, context) => {
    const plan = await planCube(context, draft);
    const version = await saveDraft(CUBE_DRAFTS, context, { definition: draft, expected });
    compileDraftAhead(context, [plan]);
    return { result: { ...plannedOf(plan), version } };
  },
});

/** What draft.preview runs for a cube: its file, who would see what, and its numbers. */
const cubePreview: DraftStep = {
  output: CubePreviewResult,
  run: async ({ name }, context) => {
    const { definition, version } = await readDraft(CUBE_DRAFTS, context, name);
    return { ...(await previewCube(context, definition)), version };
  },
};

/** What publish says of a key Cube counted fewer values of than the mart has rows. */
function repeats(key: Key, mart: string, counted: { rows: number; keys: number }): string {
  const held = `its ${String(counted.rows)} rows hold ${String(counted.keys)} values. Nothing was published.`;
  return key.columns.length > 1
    ? `${key.columns.join(" and ")} together aren't different on every row of ${mart}, or one of them is empty on some rows: ${held} Pick other columns with primary_key.`
    : `${key.column} isn't different on every row of ${mart}: ${held} Pick another key with primary_key.`;
}

/**
 * What draft.publish runs for a cube: Cube runs every metric and counts a key dbt doesn't test,
 * then the new file is committed. It never changes a cube that is there.
 */
const cubePublish: DraftStep = {
  output: Type.Object(PlannedCube),
  run: async ({ name: cube, version }, context) =>
    publishChecked(
      context,
      CUBE_DRAFTS,
      { name: cube, version },
      {
        plan: planCube,
        first: async (planned, draft) => {
          const { keyCheck, key, lookupCounts } = planned;
          const [repeated] = [
            ...(await lookupRepeats(context, lookupCounts)),
            ...(await joinRepeats(context, planned)),
          ];
          if (repeated !== undefined) {
            throw new CommandError("invalid_input", repeated);
          }
          await runJoins(context, planned);
          if (keyCheck === undefined) {
            return;
          }
          const { rows, keys } = await countKey(context, keyCheck);
          if (rows !== keys) {
            throw new CommandError("invalid_input", repeats(key, draft.mart, { rows, keys }));
          }
        },
        check: ({ members, onCalendar }) => {
          // A field of the calendar has Cube run the cube's join to it.
          const across = onCalendar ? [`${CALENDAR}.is_weekend`] : [];
          const metrics = members.filter(({ kind }) => kind === "metric").map(({ name }) => name);
          if (metrics.length > 0) {
            return {
              what: metrics.join(", "),
              query: { measures: metrics, ...(onCalendar && { dimensions: across }), limit: 1 },
            };
          }
          // A cube of dimensions only is run by its dimensions.
          const dimensions = members.map(({ name }) => name);
          return {
            what: dimensions.join(", "),
            query: { dimensions: [...dimensions, ...across], limit: 1 },
          };
        },
        commit: async (planned, draft) => {
          const coverage = await withCoverageCube(context, { ...draft, table: planned.table });
          const added = `${coverage.length === 0 ? "" : ADDED_COVERAGE}${planned.beside.length === 0 ? "" : ADDED_CALENDAR}`;
          return {
            also: [...coverage, ...planned.beside],
            message: `Add cube "${draft.title}"${added}`,
            result: plannedOf(planned),
          };
        },
      },
    ),
};

export const cubeKept: KeptKind = {
  ...modelKept({
    approval: { guidance: PREVIEWED, summary: cubeDraftSummary },
    drafts: CUBE_DRAFTS,
    batchable: "cube",
    Named,
    Kept: Type.Object({ ...CubeDraftBody.properties, version: Version }),
    listing: {
      fields: { mart: Type.String() },
      of: ({ mart }) => ({ mart }),
    },
  }),
  preview: cubePreview,
  publish: cubePublish,
};
