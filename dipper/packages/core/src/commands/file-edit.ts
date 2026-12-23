// The command that saves a draft of one model file's text, and the draft's kind of the draft.*
// commands, as cube.edit and cube.view.edit have them (model/file-edit.ts): for developers and
// Dipper's support account, and never external MCP. No routine or batch publishes such a draft.
import Type, { type TObject, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Command } from "../command.ts";
import { modelKept, type KeptKind } from "../drafts/kind.ts";
import { Replacements } from "../drafts/replacement.ts";
import { ReadVersion, Version } from "../drafts/schemas.ts";
import type { DraftSummary } from "../drafts/versioned.ts";
import {
  editFileDraft,
  fileEditSteps,
  type FileDraft,
  type FileEdits,
  type FilePlan,
} from "../model/file-edit.ts";
import { FOR_AUTHORS } from "./roles.ts";

interface Spec {
  /** The command that saves the draft, such as cube.edit, and what it says of itself. */
  readonly name: string;
  readonly description: string;
  /** The input key that names the draft, such as cube, and what a name may be. */
  readonly key: string;
  readonly Name: TSchema;
  /** What a checked draft tells its author, and the stored draft. */
  readonly Told: TObject;
  readonly Body: TObject;
  /** What the draft's preview returns, where it shows more than the draft tells and its version. */
  readonly Previewed?: TObject;
  /** What the file defines, as the draft's kind and the commit name it: cube, or Cube view. */
  readonly noun: string;
  /** What the agent does before a publish, and what the person is asked. */
  readonly guidance: string;
  readonly summary: DraftSummary;
}

/** What every such command takes beside the key that names the draft. */
const Changes = { edits: Replacements, version: ReadVersion };
const Changed = Type.Object(Changes);

export function fileEditKind<D extends FileDraft, P extends FilePlan>(
  kind: FileEdits<D, P>,
  spec: Spec,
): { edit: Command; kept: KeptKind } {
  const { name, description, key, Name, Told, Body, noun } = spec;
  const Saved = Type.Object({ ...Told.properties, version: Version });
  const edit = defineCommand({
    name,
    description,
    input: Type.Object({ [key]: Name, ...Changes }, { additionalProperties: false }),
    output: Saved,
    effects: "write",
    draft: true,
    ...FOR_AUTHORS,
    run: async (given: unknown, context) => {
      const named = Value.Check(Type.Record(Type.String(), Type.Unknown()), given) && given[key];
      if (typeof named !== "string" || !Value.Check(Changed, given)) {
        throw new Error(`${name} ran with an input its schema doesn't allow.`);
      }
      const { edits, version } = given;
      return { result: await editFileDraft(kind, context, { name: named, edits, version }) };
    },
  });
  const kept = {
    ...modelKept({
      approval: { guidance: spec.guidance, summary: spec.summary },
      drafts: kind.drafts,
      key,
      singular: `edit of the ${noun}`,
      plural: `${noun} edits`,
      Named: Type.Object({ [key]: Name }, { additionalProperties: false }),
      Kept: Type.Object({ ...Body.properties, version: Version }),
    }),
    ...fileEditSteps(kind, {
      Previewed: spec.Previewed ?? Saved,
      Told,
      message: (draft) => `Edit ${noun} "${draft}"`,
    }),
  };
  return { edit, kept };
}
