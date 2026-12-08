// cube.get and cube.edit, and their kind of the draft.* commands
// (concept/metrics.md#changing-the-model): developers and Dipper's support account change a cube by
// changing its file's text as one shared draft. Dipper checks the file as it would be, Cube
// compiles it and runs what changed, and a publish commits it as the person. The in-app agent
// drafts unasked, and Dipper asks before every publish.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { checkCubeEdit } from "../cubes/edit-check.ts";
import { CubeEdit, CubeEditBody, hashOf, replaced } from "../cubes/edit-draft.ts";
import { liveOf, planCubeEdit, type CubeEditPlan } from "../cubes/edit-plan.ts";
import { editNumbers } from "../cubes/edit-numbers.ts";
import { CubeEditPreviewResult, CubeEditResult, CubeEditTold as Told } from "../cubes/edit-told.ts";
import { CUBE_EDIT_DRAFTS } from "../cubes/stored.ts";
import { cubeEditSummary } from "../cubes/summary.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import { storeOf } from "../drafts/store.ts";
import { readDraft, saveDraft } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { findCube, readModel, type Located } from "../model/model.ts";
import { publishChecked } from "../model/publish.ts";
import { modelKept, namedVersion, type KeptKind } from "../drafts/kind.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ cube: CubeEdit.properties.cube }, { additionalProperties: false });
const toldOf = ({ name, file, changes, uses, warnings }: CubeEditPlan) => ({
  name,
  file,
  changes,
  uses,
  warnings,
});

export const cubeGet: Command = defineCommand({
  name: "cube.get",
  description: `Returns a cube's file from the client repo as published, whole and as written, and the cube's open draft when it has one: the file as the draft would leave it, and the draft's version. ${ONLY} Read it before cube.edit, which replaces text of the draft where there is one, and of the published file where there isn't.`,
  input: Named,
  output: Type.Object({
    cube: Type.String(),
    file: Type.String({ description: "The file's path in the client repo." }),
    text: Type.String({ description: "The published file's text." }),
    draft: Type.Optional(
      Type.Object({ text: Type.String(), version: Version, by: Type.String(), at: Type.String() }),
    ),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  example: { cube: "orders" },
  run: async ({ cube }, context) => {
    const { file, text } = await fileOf(context, cube);
    const { version, draft } = await storeOf(CUBE_EDIT_DRAFTS.store(context)).get(cube);
    const open = draft && { text: draft.definition.text, version, by: draft.by, at: draft.at };
    return { result: { cube, file, text, ...(open && { draft: open }) } };
  },
});

export const cubeEdit: Command = defineCommand({
  name: "cube.edit",
  description: `Changes a cube by replacing text in its file, and saves the result as the cube's one shared draft. ${ONLY} Each replacement gives old, text that is in the file exactly once, and new, what takes its place. They are made in order, and one that can't be made leaves the draft as it was. The first call starts the draft from the published file. Each later call changes the draft, and names the version the last call returned. One draft may change anything in the file: the cube's metrics, dimensions, and segments, its title, description, joins, key, what it reads, pre-aggregations, and access policy, and any other cube or view in the same file. Cube decides whether the file is valid, at the preview and the publish. It is refused when an app, hub, alert, skill, setting, or Home uses a member the file would no longer hold: remove it from those first, or rename it with model.rename. The cube keeps its name. Returns what the draft changes, what uses it, the draft's new version, and warnings: changes to who can see something, to what the cube reads, or outside the cube, a metric's title another metric has, and personal data read without meta.pii: true. Tell the person every warning. Nothing is published: draft.preview has Cube compile the file and run what changed, and draft.publish writes it.`,
  input: Type.Object(
    { ...CubeEdit.properties, version: ReadVersion },
    { additionalProperties: false },
  ),
  output: CubeEditResult,
  effects: "write",
  draft: true,
  ...FOR_AUTHORS,
  run: async ({ cube, edits, version }, context) => {
    const stored = await storeOf(CUBE_EDIT_DRAFTS.store(context)).get(cube);
    const start = stored.draft?.definition ?? (await startOf(context, cube));
    const expected = stored.draft === undefined ? 0 : stored.version;
    if (version !== (stored.draft && stored.version)) {
      throw new CommandError(
        "conflict",
        stored.draft === undefined
          ? `There is no draft of ${cube} at version ${String(version)}. Leave the version out to start one from the published file.`
          : `The draft of ${cube} is at version ${String(expected)}. Read it with cube.get, then name that version, so nobody changes a draft they haven't seen.`,
      );
    }
    // A draft the file changed under is told so, whatever the replacements are.
    await liveOf(context, start);
    const definition = { ...start, text: replaced(start.text, edits) };
    const plan = await planCubeEdit(context, definition);
    const saved = await saveDraft(CUBE_EDIT_DRAFTS, context, { definition, expected });
    return { result: { ...toldOf(plan), version: saved } };
  },
});

/** The cube's YAML file. Says what cube.edit needs where the model has none Dipper can read. */
async function fileOf(context: Context, name: string): Promise<Located> {
  try {
    return findCube(await readModel(context.repoDir), name);
  } catch (error) {
    if (error instanceof CommandError) {
      throw new CommandError(
        error.code,
        `${error.message} cube.edit changes a cube that a plain YAML file defines. A cube written in JavaScript, or in a file with Jinja, is changed in the client repo: Dipper has no command for that yet.`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** A new draft of the cube, which holds the published file as it is. */
async function startOf(context: Context, name: string) {
  const { cube, file, text } = await fileOf(context, name);
  return { cube: name, title: cube.title ?? name, file, text, base: hashOf(text) };
}

/** A cube's file draft, as the draft.* commands take it. No routine or batch publishes one. */
export const cubeEditKept: KeptKind = {
  ...modelKept({
    approval: {
      guidance:
        "Show the person what the draft changes and what uses it with draft.preview, then run draft.publish with the version it returns.",
      summary: cubeEditSummary,
    },
    drafts: CUBE_EDIT_DRAFTS,
    key: "cube",
    singular: "edit of the cube",
    plural: "cube edits",
    Named,
    Kept: Type.Object({ ...CubeEditBody.properties, version: Version }),
  }),
  preview: {
    output: CubeEditPreviewResult,
    run: async ({ name }, context) => {
      const kept = await readDraft(CUBE_EDIT_DRAFTS, context, name);
      const plan = await planCubeEdit(context, kept.definition);
      await checkCubeEdit(context, plan);
      const numbers = await editNumbers(context, plan);
      return {
        ...toldOf(plan),
        ...(numbers.length === 0 ? {} : { numbers }),
        version: kept.version,
      };
    },
  },
  publish: {
    output: Told,
    run: async (call, context) =>
      publishChecked(
        context,
        CUBE_EDIT_DRAFTS,
        { name: call.name, version: namedVersion(call) },
        {
          plan: planCubeEdit,
          first: async (planned) => checkCubeEdit(context, planned),
          check: () => undefined,
          commit: (planned) => ({
            message: `Edit cube "${call.name}"`,
            result: toldOf(planned),
          }),
        },
      ),
  },
};
