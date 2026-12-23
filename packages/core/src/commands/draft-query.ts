// draft.query: runs a normal Cube query (dimensions, dates, filters, segments, order, limit, sql)
// over open Cube-model drafts in an isolated draft overlay, with full caller group/PII enforcement.
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { QueryInput, QueryResult } from "../cube/schema.ts";
import { planAudience } from "../cubes/audience.ts";
import { planCube } from "../cubes/plan.ts";
import {
  AUDIENCE_DRAFTS,
  CUBE_DRAFTS,
  CUBE_EDIT_DRAFTS,
  VIEW_DRAFTS,
  VIEW_EDIT_DRAFTS,
} from "../cubes/stored.ts";
import { planView } from "../cubes/view-plan.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { Version } from "../drafts/schemas.ts";
import { listDrafts, readDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import { withCubeDrafts, type DraftFile } from "../model/cube-draft.ts";
import { runQuery } from "../query/run.ts";
import { loadItem, orderByDeps, planOrderedBatch } from "./model-batch.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const CUBE_DRAFT_KINDS = [
  "metric",
  "segment",
  "dimension",
  "cube",
  "cube.edit",
  "cube.view",
  "cube.view.edit",
  "cube.access",
] as const;

const CubeDraftKind = Type.Enum(CUBE_DRAFT_KINDS, {
  description: "A Cube-model draft kind to include in the query overlay.",
});

const SelectedDraft = Type.Object(
  {
    kind: CubeDraftKind,
    name: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const DraftRef = Type.Object({
  kind: CubeDraftKind,
  name: Type.String(),
  version: Version,
});

type CubeDraftKind = Static<typeof CubeDraftKind>;
type SelectedDraft = Static<typeof SelectedDraft>;
type AppliedDraft = Static<typeof DraftRef>;

async function listIfStored<D extends object>(
  drafts: Drafts<D>,
  context: Context,
  kind: CubeDraftKind,
): Promise<SelectedDraft[]> {
  if (drafts.store(context) === undefined) {
    return [];
  }
  return (await listDrafts(drafts, context)).map(({ name }) => ({ kind, name }));
}

async function allOpenCubeDrafts(context: Context): Promise<SelectedDraft[]> {
  const lists = await Promise.all([
    listIfStored(CUBE_DRAFTS, context, "cube"),
    listIfStored(CUBE_EDIT_DRAFTS, context, "cube.edit"),
    listIfStored(DIMENSION_DRAFTS, context, "dimension"),
    listIfStored(SEGMENT_DRAFTS, context, "segment"),
    listIfStored(METRIC_DRAFTS, context, "metric"),
    listIfStored(VIEW_DRAFTS, context, "cube.view"),
    listIfStored(VIEW_EDIT_DRAFTS, context, "cube.view.edit"),
    listIfStored(AUDIENCE_DRAFTS, context, "cube.access"),
  ]);
  return lists.flat();
}

/** The model's files with the drafts laid over them so far, and the drafts they hold. */
interface Overlay {
  readonly context: Context;
  readonly selected: readonly SelectedDraft[];
  readonly edits: Map<string, string>;
  readonly applied: AppliedDraft[];
}

/** Lays the selected drafts of one kind over the model, in the files each one plans. */
async function applyKind<D extends object>(
  { context, selected, edits, applied }: Overlay,
  kind: CubeDraftKind,
  drafts: Drafts<D>,
  plan: (definition: D) => readonly DraftFile[] | Promise<readonly DraftFile[]>,
): Promise<void> {
  for (const item of selected.filter((each) => each.kind === kind)) {
    const { definition, name, version } = await readDraft(drafts, context, item.name);
    for (const { file, text } of await plan(definition)) {
      edits.set(file, text);
    }
    applied.push({ kind, name, version });
  }
}

async function applyMembers(
  { context, selected, edits, applied }: Overlay,
  includeDeps: boolean,
): Promise<void> {
  const loaded = await Promise.all(
    selected.flatMap(({ kind, name }) =>
      kind === "metric" || kind === "segment" || kind === "dimension"
        ? [loadItem(context, { kind, name })]
        : [],
    ),
  );
  if (loaded.length === 0) {
    return;
  }
  const ordered = await orderByDeps(context, loaded, { includeDeps, edits });
  const planned = await planOrderedBatch(context, ordered, edits);
  for (const [file, text] of planned.edits) {
    edits.set(file, text);
  }
  for (const item of ordered) {
    applied.push({ kind: item.kind, name: item.name, version: item.kept.version });
  }
}

async function buildOverlay(
  context: Context,
  requested: readonly SelectedDraft[] | undefined,
): Promise<{
  readonly files: DraftFile[];
  readonly edits: ReadonlyMap<string, string>;
  readonly drafts: AppliedDraft[];
}> {
  const selected = requested ?? (await allOpenCubeDrafts(context));
  if (selected.length === 0) {
    throw new CommandError(
      "not_found",
      "There are no open Cube drafts to query. Use query.run for published metrics.",
    );
  }
  const edits = new Map<string, string>();
  const applied: AppliedDraft[] = [];
  const overlay: Overlay = { context, selected, edits, applied };
  await applyKind(overlay, "cube", CUBE_DRAFTS, async (definition) => {
    const plan = await planCube(context, definition);
    return [plan, ...plan.beside];
  });
  await applyKind(overlay, "cube.edit", CUBE_EDIT_DRAFTS, (definition) => [definition]);
  await applyMembers(overlay, requested !== undefined);
  await applyKind(overlay, "cube.view", VIEW_DRAFTS, async (definition) => [
    await planView(context, definition),
  ]);
  await applyKind(overlay, "cube.view.edit", VIEW_EDIT_DRAFTS, (definition) => [definition]);
  await applyKind(overlay, "cube.access", AUDIENCE_DRAFTS, async (definition) => [
    await planAudience(context, definition),
  ]);
  const files = [...edits.entries()].map(([file, text]) => ({ file, text }));
  return { files, edits, drafts: applied };
}

export const draftQuery = defineCommand({
  name: "draft.query",
  description: `Runs a Cube query against open Cube-model drafts in an isolated overlay, without publishing anything. ${ONLY} Supports dimensions, timeDimensions, filters, segments, order, limit, total, and sql so you can split or slice a drafted metric, dimension, segment, cube, view, or access policy (even on a cube with no counting date). Omit drafts to overlay every open Cube draft, or pass drafts to scope which ones apply (open member dependencies are pulled in automatically). Results follow the caller's groups and scopes.`,
  input: Type.Object(
    {
      ...QueryInput.properties,
      drafts: Type.Optional(
        Type.Array(SelectedDraft, {
          minItems: 1,
          maxItems: 50,
          description:
            "Optional list of open Cube drafts to overlay. Omitted overlays every open Cube draft.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    ...QueryResult.properties,
    drafts: Type.Array(DraftRef, { description: "The open drafts overlaid for this query." }),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  example: {
    measures: ["orders.repeat_rate"],
    dimensions: ["orders.first_order_month"],
    limit: 20,
  },
  run: async ({ drafts: requested, ...query }, context) => {
    const overlay = await buildOverlay(context, requested);
    return withCubeDrafts(context, overlay.files, async (cube) => {
      const { result, asOf } = await runQuery(
        query,
        { ...context, cube },
        undefined,
        overlay.edits,
      );
      return { result: { ...result, drafts: overlay.drafts }, asOf };
    });
  },
});
