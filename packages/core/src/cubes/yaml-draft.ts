// What cube.yaml.draft takes and how a cube's YAML draft is stored and patched. No Node modules,
// so the browser can read the draft types too.
import Type, { type Static } from "typebox";
import { ReadVersion } from "../drafts/inputs.ts";
import { invalidInput } from "../errors.ts";
import { MODEL_NAME } from "../metrics/names.ts";

/** One exact-match text replacement to apply to a cube's YAML file. */
export const CubeYamlEdit = Type.Object(
  {
    old: Type.String({
      minLength: 1,
      description: "Exact snippet in the current YAML (matching exactly once).",
    }),
    new: Type.String({
      description: "Replacement YAML snippet (may be empty to delete).",
    }),
  },
  { additionalProperties: false },
);
export type CubeYamlEdit = Static<typeof CubeYamlEdit>;

export const CubeYamlDraftInput = Type.Object(
  {
    cube: Type.String({
      pattern: MODEL_NAME,
      description: "The cube's name in queries, such as orders.",
    }),
    yaml: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "Full YAML file text holding the cube. Give yaml or edits, not both. Required for a new cube.",
      }),
    ),
    edits: Type.Optional(
      Type.Array(CubeYamlEdit, {
        minItems: 1,
        description:
          "Sequential exact-match replacements applied to an open draft or the published cube file. Give edits or yaml, not both.",
      }),
    ),
    version: ReadVersion,
  },
  { additionalProperties: false },
);
export type CubeYamlDraftInput = Static<typeof CubeYamlDraftInput>;

export const CubeYamlDraft = Type.Object({
  cube: Type.String({ pattern: MODEL_NAME }),
  title: Type.String(),
  yaml: Type.String(),
  baseHash: Type.Optional(Type.String()),
});
export type CubeYamlDraft = Static<typeof CubeYamlDraft>;

export const CubeYamlDraftBody = Type.Object({
  name: Type.String({ description: "The cube's name in queries, which the draft is kept by." }),
  definition: CubeYamlDraft,
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
});
export type CubeYamlDraftBody = Static<typeof CubeYamlDraftBody>;

export const KeptCubeYamlDraft = Type.Object({
  ...CubeYamlDraftBody.properties,
  version: Type.Integer(),
});
export type KeptCubeYamlDraft = Static<typeof KeptCubeYamlDraft>;

/** Normalizes Windows CRLF line endings to LF so exact matches and hashes stay consistent. */
export function normalizeNewlines(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/**
 * Applies sequential exact-match edits to `base`. Throws invalid_input when an edit matches zero
 * times or more than once.
 */
export function applyYamlEdits(base: string, edits: readonly CubeYamlEdit[]): string {
  let current = normalizeNewlines(base);
  for (const [index, edit] of edits.entries()) {
    const label = `Edit ${String(index + 1)}`;
    const oldText = normalizeNewlines(edit.old);
    if (oldText.length === 0) {
      throw invalidInput(`${label} has an empty old snippet.`);
    }
    const first = current.indexOf(oldText);
    if (first === -1) {
      throw invalidInput(
        `${label} didn't match the cube's YAML. Read the latest text with cube.get or draft.get first.`,
      );
    }
    if (current.includes(oldText, first + 1)) {
      throw invalidInput(
        `${label} matched more than once; include more surrounding lines so it matches once.`,
      );
    }
    const newText = normalizeNewlines(edit.new);
    current = `${current.slice(0, first)}${newText}${current.slice(first + oldText.length)}`;
  }
  return current;
}
