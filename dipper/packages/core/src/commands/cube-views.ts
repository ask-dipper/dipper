import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { VIEW_DRAFTS } from "../cubes/stored.ts";
import { viewDraftSummary } from "../cubes/summary.ts";
import { ViewDraft, ViewDraftBody, ViewName } from "../cubes/view-draft.ts";
import { checkView, removeView } from "../cubes/view-lifecycle.ts";
import { planView, type ViewPlan } from "../cubes/view-plan.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { PREVIEWED, readDraft, saveDraft } from "../drafts/versioned.ts";
import { publishChecked } from "../model/publish.ts";
import { modelKept, type DraftStep, type KeptKind } from "../drafts/kind.ts";
import { DraftRef, withDraftsOf } from "./draft-overlay.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ view: ViewName }, { additionalProperties: false });
const Planned = {
  ...ViewDraft.properties,
  file: Type.String(),
  changes: Type.Boolean(),
  uses: Type.Array(Type.String()),
  definition: Type.String({ description: "The native Cube view YAML as it would be published." }),
};
const Drafted = Type.Object({
  ...Planned,
  drafts: Type.Array(DraftRef, {
    description: "The open drafts of the view's cubes this read. Publish them before the view.",
  }),
  warnings: Type.Array(Type.String()),
  version: Version,
});

/** The view planned and checked over its cubes' open drafts, which publishing it doesn't read. */
async function overDrafts(
  live: Context,
  definition: ViewDraft,
  check?: (over: Context, plan: ViewPlan) => Promise<void>,
) {
  const cubes = definition.paths.flatMap(({ path }) => path.split("."));
  const {
    result: plan,
    drafts,
    warnings,
  } = await withDraftsOf(live, [...new Set(cubes)], async (over) => {
    const planned = await planView(over, definition);
    await check?.(over, planned);
    return planned;
  });
  return { plan, told: { drafts, warnings } };
}

/** The plan as a command returns it: everything but what Dipper keeps to check and publish it. */
function plannedOf({ text, checkedInputs, query, ...planned }: ViewPlan) {
  return { ...planned, definition: text };
}

const draft = defineCommand({
  name: "cube.view.draft",
  description: `Saves a versioned draft of a Cube view, a selection of existing measures and dimensions, in place of the draft the view had. ${ONLY} Name the fact cube first, then existing many-to-one or one-to-one join paths for dimensions. With multi_fact, name the fact cubes first, two unless facts says how many, and then the dimension cubes they all join directly. You can add measures calculated across them, naming the facts' measures in braces by their names in the view. Name every field, with an optional alias; all named groups must already see all source fields. Saving the draft doesn't publish the view.`,
  input: Type.Object(
    { ...ViewDraft.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: Drafted,
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ version: expected, ...definition }, context) => {
    const { plan, told } = await overDrafts(context, definition);
    const version = await saveDraft(VIEW_DRAFTS, context, { expected, definition });
    return { result: { ...plannedOf(plan), ...told, version } };
  },
});

/** What draft.preview runs for a view: Cube checks it privately, and no data comes back. */
const preview: DraftStep = {
  output: Drafted,
  run: async ({ name }, live) => {
    const { definition, version } = await readDraft(VIEW_DRAFTS, live, name);
    const { plan, told } = await overDrafts(live, definition, checkView);
    return { ...plannedOf(plan), ...told, version };
  },
};

/** What draft.publish runs for a view: Cube checks its fields and audience, then it is committed. */
const publish: DraftStep = {
  output: Type.Object(Planned),
  run: async ({ name, version }, context) =>
    publishChecked(
      context,
      VIEW_DRAFTS,
      { name, version },
      {
        plan: planView,
        first: async (planned) => checkView(context, planned),
        check: () => undefined,
        commit: (plan) => ({
          result: plannedOf(plan),
          message: `${plan.changes ? "Change" : "Add"} Cube view "${plan.title}"`,
        }),
      },
    ),
};

export const viewKept: KeptKind = {
  ...modelKept({
    approval: { guidance: PREVIEWED, summary: viewDraftSummary },
    drafts: VIEW_DRAFTS,
    key: "view",
    singular: "Cube view",
    batchable: "cube",
    Named,
    Kept: Type.Object({ ...ViewDraftBody.properties, version: Version }),
  }),
  preview,
  publish,
};

const remove = defineCommand({
  name: "cube.view.remove",
  description: `Removes a Cube view, made in Dipper or written by hand, if nothing uses it and Cube can load the model without it. The view's file is removed, so a view that shares its file is taken out with cube.view.edit. ${ONLY} No source cube or mart is changed.`,
  input: Named,
  output: Type.Object({ name: ViewName, file: Type.String() }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ view }, context) => ({ result: await removeView(context, view) }),
});

export const cubeViewCommands: Command[] = [draft, remove];
