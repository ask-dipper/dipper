// cube.get and cube.edit, and their kind of the draft.* commands
// (concept/metrics.md#changing-the-model): developers and Dipper's support account change a cube by
// changing its file's text as one shared draft. Dipper checks the file as it would be, Cube
// compiles it and runs what changed, and a publish commits it as the person. The in-app agent
// drafts unasked, and Dipper asks before every publish.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { checkCubeEdit } from "../cubes/edit-check.ts";
import { CubeEdit, CubeEditBody, type CubeEditDraft } from "../cubes/edit-draft.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { editNumbers } from "../cubes/edit-numbers.ts";
import { liveOf, planCubeEdit } from "../cubes/edit-plan.ts";
import { CubeEditPreviewResult, CubeEditTold } from "../cubes/edit-told.ts";
import { CUBE_EDIT_DRAFTS } from "../cubes/stored.ts";
import { cubeEditSummary } from "../cubes/summary.ts";
import type { KeptKind } from "../drafts/kind.ts";
import { OpenFileDraft } from "../drafts/schemas.ts";
import { CommandError } from "../errors.ts";
import { openDraftOf } from "../model/file-edit.ts";
import { findCube, readModel, type Located } from "../model/model.ts";
import { fileEditKind } from "./file-edit.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const Named = Type.Object({ cube: CubeEdit.properties.cube }, { additionalProperties: false });

export const cubeGet: Command = defineCommand({
  name: "cube.get",
  description: `Returns a cube's file from the client repo as published, whole and as written, and the cube's open draft when it has one: the file as the draft would leave it, and the draft's version. ${ONLY} Read it before cube.edit, which replaces text of the draft where there is one, and of the published file where there isn't.`,
  input: Type.Object({ name: CubeEdit.properties.cube }, { additionalProperties: false }),
  output: Type.Object({
    cube: Type.String(),
    file: Type.String({ description: "The file's path in the client repo." }),
    text: Type.String({ description: "The published file's text." }),
    draft: OpenFileDraft,
  }),
  effects: "read",
  thread: true,
  ...FOR_AUTHORS,
  example: { name: "orders" },
  run: async ({ name: cube }, context) => {
    const { file, text } = await fileOf(context, cube);
    const open = await openDraftOf(CUBE_EDIT_DRAFTS, context, cube);
    return { result: { cube, file, text, ...(open && { draft: open }) } };
  },
});

const { edit, kept } = fileEditKind(
  {
    drafts: CUBE_EDIT_DRAFTS,
    readCommand: "cube.get",
    start: startOf,
    live: liveOf,
    plan: planCubeEdit,
    check: checkCubeEdit,
    previewed: editNumbers,
  },
  {
    name: "cube.edit",
    description: `Changes a cube by replacing text in its file, and saves the result as the cube's one shared draft. ${ONLY} Each replacement gives old, text that is in the file exactly once, and new, what takes its place. They are made in order, and one that can't be made leaves the draft as it was. The first call starts the draft from the published file. Each later call changes the draft, and names the version the last call returned. One draft may change anything in the file: the cube's metrics, dimensions, and segments, its title, description, joins, key, what it reads, and access policy, and any other cube or view in the same file. Cube decides whether the file is valid, at the preview and the publish. Pre-aggregations are refused: for a slow question, build a summary table with dbt.draft and add a cube on it. It is refused when an app, hub, alert, skill, setting, or Home uses a member the file would no longer hold: remove it from those first, or rename it with model.rename. The cube keeps its name. A member whose name changes here is a new one, so notes and activity stay behind with the old one: model.rename keeps them. Returns what the draft changes, what uses it, the draft's new version, and warnings: changes to who can see something, to what the cube reads, or outside the cube, a metric's title another metric has, personal data read without meta.pii: true, and members whose existing links will stop opening. Tell the person every warning. Nothing is published: draft.preview has Cube compile the file and run what changed, and draft.publish writes it.`,
    key: "cube",
    Name: Named.properties.cube,
    Told: CubeEditTold,
    Previewed: CubeEditPreviewResult,
    Body: CubeEditBody,
    noun: "cube",
    guidance:
      "Show the person what the draft changes, the numbers it moves, and what uses it with draft.preview, then run draft.publish with the version it returns.",
    summary: cubeEditSummary,
  },
);
export const cubeEdit: Command = edit;
/** The file draft as the draft.* commands take it. */
export const cubeEditKept: KeptKind = kept;

/** The cube's YAML file. Says what cube.edit needs where the model has none Dipper can read. */
async function fileOf(context: Context, name: string): Promise<Located> {
  try {
    return findCube(await readModel(context.repoDir), name);
  } catch (error) {
    if (error instanceof CommandError) {
      throw new CommandError(
        error.code,
        `${error.message} cube.edit changes a cube that a plain YAML file defines. It can't edit JavaScript cubes or files that contain Jinja.`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** A new draft of the cube, which holds the published file as it is. */
async function startOf(context: Context, name: string): Promise<CubeEditDraft> {
  const { cube, file, text } = await fileOf(context, name);
  return { cube: name, title: cube.title ?? name, file, text, base: hashOf(text) };
}
