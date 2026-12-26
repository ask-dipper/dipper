// cube.view.get and cube.view.edit, and their kind of the draft.* commands
// (concept/metrics.md#managing-cube-views): developers and Dipper's support account change a Cube
// view, written by hand or made in Dipper, by changing its file's text as one shared draft. Cube
// compiles the file and says which fields each group would see, runs every field of a changed
// view, and a publish commits the file as the person.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { ViewEditPreviewResult, ViewEditTold } from "../cubes/edit-told.ts";
import { VIEW_EDIT_DRAFTS } from "../cubes/stored.ts";
import { viewEditSummary } from "../cubes/summary.ts";
import { ViewName } from "../cubes/view-draft.ts";
import { checkViewEdit } from "../cubes/view-edit-check.ts";
import { ViewEditBody, type ViewEditDraft } from "../cubes/view-edit-draft.ts";
import { liveViewFile, planViewEdit, viewFileOf } from "../cubes/view-edit-plan.ts";
import type { KeptKind } from "../drafts/kind.ts";
import { OpenFileDraft } from "../drafts/schemas.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { openDraftOf } from "../model/file-edit.ts";
import { managedViewIn } from "../model/view-check.ts";
import { fileEditKind } from "./file-edit.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

export const cubeViewGet: Command = defineCommand({
  name: "cube.view.get",
  description: `Returns a Cube view's file from the client repo as published, whole and as written, whether Dipper made the view, and the view's open edit when it has one: the file as the draft would leave it, and the draft's version. ${ONLY} Read it before cube.view.edit, which replaces text of the draft where there is one, and of the published file where there isn't.`,
  input: Type.Object({ name: ViewName }, { additionalProperties: false }),
  output: Type.Object({
    view: Type.String(),
    file: Type.String({ description: "The file's path in the client repo." }),
    text: Type.String({ description: "The published file's text." }),
    managed: Type.Boolean({
      description:
        "True for a view made in Dipper, which cube.view.draft can also change. False for one written by hand, which only cube.view.edit changes.",
    }),
    draft: OpenFileDraft,
  }),
  effects: "read",
  ...FOR_AUTHORS,
  example: { name: "sales_overview" },
  run: async ({ name: view }, context) => {
    const { file, text } = await viewFileOf(context.repoDir, view);
    const managed = managedViewIn(text, view) !== undefined;
    const open = await openDraftOf(VIEW_EDIT_DRAFTS, context, view);
    return { result: { view, file, text, managed, ...(open && { draft: open }) } };
  },
});

const { edit, kept } = fileEditKind(
  {
    drafts: VIEW_EDIT_DRAFTS,
    readCommand: "cube.view.get",
    start: startOf,
    live: liveViewFile,
    plan: planViewEdit,
    check: checkViewEdit,
  },
  {
    name: "cube.view.edit",
    description: `Changes a Cube view, written by hand or made in Dipper, by replacing text in its file, and saves the result as the view's one shared edit. ${ONLY} Each replacement gives old, text that is in the file exactly once, and new, what takes its place. They are made in order, and one that can't be made leaves the draft as it was. The first call starts the draft from the published file. Each later call changes the draft, and names the version the last call returned. One draft may change anything of the views in the file: their fields, join paths, titles, folders, and access policies, and it may add or remove a view. It doesn't change a cube of the same file, which cube.edit does. Cube compiles the file each time and says which fields each group would see. It is refused when an app, hub, alert, skill, setting, or Home uses a field the views would no longer hold, and when a view made in Dipper would stop following its rules. Returns what the draft changes, what uses the views, the draft's new version, and warnings, such as which groups would see more or less. Tell the person every warning. Nothing is published: draft.preview with kind cube.view.edit has Cube run every field of each changed view, and draft.publish writes the file.`,
    key: "view",
    Name: ViewName,
    Told: ViewEditTold,
    Previewed: ViewEditPreviewResult,
    Body: ViewEditBody,
    noun: "Cube view",
    guidance:
      "Show the person what the draft changes, what uses the view, and who would see more or less with draft.preview, then run draft.publish with the version it returns.",
    summary: viewEditSummary,
  },
);
export const cubeViewEdit: Command = edit;
/** The file draft as the draft.* commands take it. */
export const viewEditKept: KeptKind = kept;

/** A new draft of the view, which holds the published file as it is. */
async function startOf(context: Context, name: string): Promise<ViewEditDraft> {
  const { file, text, view } = await viewFileOf(context.repoDir, name);
  const title = typeof view["title"] === "string" ? view["title"] : name;
  return { view: name, title, file, text, base: hashOf(text) };
}
