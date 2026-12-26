// The open Cube-model drafts laid over the model's files, so draft.query and the previews can read
// what nobody has published yet (concept/edit-lifecycle.md). Nothing is written to the live model.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { planAudience } from "../cubes/audience.ts";
import { liveOf } from "../cubes/edit-plan.ts";
import { planCube } from "../cubes/plan.ts";
import { planReview } from "../cubes/review.ts";
import {
  AUDIENCE_DRAFTS,
  CUBE_DRAFTS,
  CUBE_EDIT_DRAFTS,
  REVIEW_DRAFTS,
  VIEW_DRAFTS,
  VIEW_EDIT_DRAFTS,
} from "../cubes/stored.ts";
import { liveViewFile } from "../cubes/view-edit-plan.ts";
import { planView } from "../cubes/view-plan.ts";
import { DIMENSION_DRAFTS } from "../dimensions/stored.ts";
import { seesDraft } from "../drafts/authored.ts";
import { Version } from "../drafts/schemas.ts";
import type { DraftBodies } from "../drafts/stores.ts";
import { listDrafts, readDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "../metrics/stored.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { loadItem, orderByDeps, planOrderedBatch } from "./model-batch.ts";

const CUBE_DRAFT_KINDS = [
  "metric",
  "segment",
  "dimension",
  "cube",
  "cube.edit",
  "cube.review",
  "cube.view",
  "cube.view.edit",
  "cube.access",
] as const;

const CubeDraftKind = Type.Enum(CUBE_DRAFT_KINDS, {
  description: "A Cube-model draft kind to include in the query overlay.",
});

export const SelectedDraft = Type.Object(
  {
    kind: CubeDraftKind,
    name: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

/** An open draft an overlay holds, at the version it read. */
export const DraftRef = Type.Object({
  kind: CubeDraftKind,
  name: Type.String(),
  version: Version,
});

type CubeDraftKind = Static<typeof CubeDraftKind>;
type SelectedDraft = Static<typeof SelectedDraft>;
type AppliedDraft = Static<typeof DraftRef>;

async function listIfStored<D extends object, K extends CubeDraftKind>(
  drafts: Drafts<D>,
  context: Context,
  kind: K,
) {
  if (drafts.store(context) === undefined) {
    return [];
  }
  return (await listDrafts(drafts, context))
    .filter((kept) => seesDraft(context, kept))
    .map(({ name, version, definition }) => ({ kind, name, version, definition }));
}

/** Keep the version we checked for visibility, and the definition for locating its source files. */
export type OpenCubeDraft = {
  [K in CubeDraftKind]: AppliedDraft & { kind: K; definition: DraftBodies[K]["definition"] };
}[CubeDraftKind];

/** Every open Cube-model draft the person may see. */
export async function allOpenCubeDrafts(context: Context): Promise<OpenCubeDraft[]> {
  const lists = await Promise.all([
    listIfStored(CUBE_DRAFTS, context, "cube"),
    listIfStored(CUBE_EDIT_DRAFTS, context, "cube.edit"),
    listIfStored(REVIEW_DRAFTS, context, "cube.review"),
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
  plan: (definition: D, over: Context) => readonly DraftFile[] | Promise<readonly DraftFile[]>,
): Promise<void> {
  for (const item of selected.filter((each) => each.kind === kind)) {
    const { definition, name, version } = await readDraft(drafts, context, item.name);
    for (const { file, text } of await plan(definition, { ...context, modelEdits: edits })) {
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
  const planned = await planOrderedBatch(ordered, edits);
  for (const [file, text] of planned.edits) {
    edits.set(file, text);
  }
  for (const item of ordered) {
    applied.push({ kind: item.kind, name: item.name, version: item.kept.version });
  }
}

const namesOf = (drafts: readonly AppliedDraft[]): string =>
  drafts.map(({ kind, name }) => `${kind} ${name}`).join(", ");

/** The open drafts laid over the model: the files Cube reads, and which drafts they hold. */
export interface DraftOverlay {
  readonly edits: ReadonlyMap<string, string>;
  readonly drafts: AppliedDraft[];
}

/**
 * Lays these drafts over the model in the order they build on each other. With `includeDeps`, a
 * draft that reads another brings that one along, and without it that is refused.
 */
async function layDrafts(
  context: Context,
  selected: readonly SelectedDraft[],
  {
    includeDeps,
    under,
  }: { readonly includeDeps: boolean; readonly under?: ReadonlyMap<string, string> },
): Promise<DraftOverlay> {
  const edits = new Map<string, string>(under);
  const applied: AppliedDraft[] = [];
  const overlay: Overlay = { context, selected, edits, applied };
  await applyKind(overlay, "cube", CUBE_DRAFTS, async (definition) => {
    const plan = await planCube(context, definition);
    return [plan, ...plan.beside];
  });
  await applyKind(overlay, "cube.edit", CUBE_EDIT_DRAFTS, (definition) => [definition]);
  await applyKind(overlay, "cube.review", REVIEW_DRAFTS, async (definition, over) => [
    await planReview(over, definition),
  ]);
  await applyMembers(overlay, includeDeps);
  await applyKind(overlay, "cube.view", VIEW_DRAFTS, async (definition, over) => [
    await planView(over, definition),
  ]);
  await applyKind(overlay, "cube.view.edit", VIEW_EDIT_DRAFTS, (definition) => [definition]);
  await applyKind(overlay, "cube.access", AUDIENCE_DRAFTS, async (definition, over) => [
    await planAudience(over, definition),
  ]);
  return { edits, drafts: applied };
}

/** Refuses a draft that isn't there, or that the person may not see. */
function mustBeOpen(requested: readonly SelectedDraft[], open: readonly SelectedDraft[]): void {
  const missing = requested.find(
    ({ kind, name }) => !open.some((each) => each.kind === kind && each.name === name),
  );
  if (missing !== undefined) {
    throw new CommandError(
      "not_found",
      `There is no draft of ${missing.name}. See the drafts with draft.list.`,
    );
  }
}

/** The drafts asked for laid over the model, or every open one the person may see. */
export async function overlayOf(
  context: Context,
  requested: readonly SelectedDraft[] | undefined,
): Promise<DraftOverlay> {
  const open = await allOpenCubeDrafts(context);
  mustBeOpen(requested ?? [], open);
  const selected = requested ?? open;
  if (selected.length === 0) {
    throw new CommandError(
      "not_found",
      "There are no open Cube drafts to query. Use query.run for published metrics.",
    );
  }
  return layDrafts(context, selected, { includeDeps: requested !== undefined });
}

/** The cube a draft of a cube or one of its members is on. A view's draft is on none. */
export function cubeOf({ kind, name }: SelectedDraft): string | undefined {
  if (kind === "cube.view" || kind === "cube.view.edit") {
    return undefined;
  }
  return name.split(".")[0];
}

/**
 * Throws for a draft of a cube's file that was made from another text than the published one, or
 * of a file another draft here already changes, since it holds the whole file and would hide both.
 */
async function mustStillFit(
  context: Context,
  draft: OpenCubeDraft,
  edits: ReadonlyMap<string, string>,
): Promise<void> {
  if (draft.kind === "cube.edit") {
    await liveOf(context, draft.definition);
  } else if (draft.kind === "cube.view.edit") {
    await liveViewFile(context, draft.definition);
  } else {
    return;
  }
  if (edits.has(draft.definition.file)) {
    throw new CommandError("conflict", `Another open draft changes ${draft.definition.file} too.`);
  }
}

/** What a preview worked out, what it read beyond the live model, and what to tell of it. */
interface Previewed<T> {
  readonly result: T;
  readonly drafts: AppliedDraft[];
  readonly warnings: string[];
}

/** The drafts that fit the model, laid over it, and why each other one was left out. */
interface FittingDrafts extends DraftOverlay {
  readonly warnings: string[];
}

/** Throws for a draft that builds on one the person may not see, without naming that one. */
function mustBeSeen(laid: readonly AppliedDraft[], seen: readonly AppliedDraft[]): void {
  for (const { kind, name, version } of laid) {
    const draft = seen.find((s) => s.kind === kind && s.name === name);
    if (!draft) {
      throw new CommandError("forbidden", "It builds on a draft someone else is making.");
    }
    if (draft.version !== version) {
      throw new CommandError("conflict", "A draft changed while it was being read. Try again.");
    }
  }
}

/**
 * Lays each of the `open` drafts over the model on its own, so one that no longer fits the model
 * is left out and named in a warning. `seen` is every draft the person may see, which one of these
 * may build on.
 */
export async function layFitting(
  context: Context,
  open: readonly OpenCubeDraft[],
  seen: readonly OpenCubeDraft[],
  check?: (edits: ReadonlyMap<string, string>) => Promise<void>,
): Promise<FittingDrafts> {
  let edits: ReadonlyMap<string, string> = new Map();
  const drafts: AppliedDraft[] = [];
  const warnings: string[] = [];
  for (const each of open) {
    if (drafts.some(({ kind, name }) => kind === each.kind && name === each.name)) {
      continue; // Already included as a dependency of an earlier draft.
    }
    try {
      await mustStillFit(context, each, edits);
      const laid = await layDrafts(context, [each], { includeDeps: true, under: edits });
      mustBeSeen(laid.drafts, seen);
      await check?.(laid.edits);
      ({ edits } = laid);
      drafts.push(
        ...laid.drafts.filter(
          ({ kind, name }) => !drafts.some((had) => had.kind === kind && had.name === name),
        ),
      );
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      warnings.push(
        `The open ${each.kind} draft of ${each.name} was left out, because it doesn't fit the model: ${error.message}`,
      );
    }
  }
  return { edits, drafts, warnings };
}

/**
 * The open drafts of these cubes and their members laid over the model, for a preview that would
 * otherwise only see what is published. One that no longer fits the model is left out and named in
 * a warning, not a reason to refuse the preview. Where the preview can't be worked out without it,
 * the refusal says so too.
 */
export async function withDraftsOf<T>(
  context: Context,
  cubes: readonly string[],
  preview: (over: Context) => Promise<T>,
): Promise<Previewed<T>> {
  const seen = await allOpenCubeDrafts(context);
  const open = seen.filter((draft) => cubes.includes(cubeOf(draft) ?? ""));
  const { edits, drafts, warnings } = await layFitting(context, open, seen);
  const over = edits.size === 0 ? context : { ...context, modelEdits: edits };
  const result = await preview(over).catch((error: unknown) => {
    if (error instanceof CommandError && drafts.length + warnings.length > 0) {
      const read =
        drafts.length === 0
          ? []
          : [
              `This read open drafts nobody has published: ${namesOf(drafts)}. If one is the cause, fix it, or take it out with draft.discard.`,
            ];
      throw new CommandError(error.code, [error.message, ...read, ...warnings].join(" "), {
        cause: error,
      });
    }
    throw error;
  });
  if (drafts.length > 0) {
    warnings.push(
      `This reads open drafts nobody has published: ${namesOf(drafts)}. Publish what it needs with draft.publish first.`,
    );
  }
  return { result, drafts, warnings };
}
