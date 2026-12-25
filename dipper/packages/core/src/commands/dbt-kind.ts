// Installs each dbt kind's shared publish steps and its command for removing a relation.
import Type, { type TString } from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { Removed, removeUnread } from "../dbt/drop-relation.ts";
import { publishStep, type Publishing, type Writes } from "../dbt/publish.ts";
import type { DraftStep } from "../drafts/kind.ts";
import type { CheckedKind } from "../loads/draft-checks.ts";
import type { RepoChange } from "../repo/files.ts";
import { FOR_AUTHORS } from "./roles.ts";

/** A file a draft writes, with its whole text. */
export const WholeFile = Type.Object({
  file: Type.String({ description: "The file's path in the client repo." }),
  text: Type.String({ description: "The file's whole text as publishing would write it." }),
});

/** A kind's remove command, which removeUnread runs: what it takes and returns are under its key. */
interface Removal {
  readonly name: string;
  readonly description: string;
  readonly Name: TString;
  readonly files: (repoDir: string, name: string) => Promise<readonly RepoChange[]>;
}

/** The remove command of a model, a snapshot, or a seed. */
function removeCommand(
  { key, noun }: { readonly key: string; readonly noun: string },
  { name, description, Name, files }: Removal,
): Command {
  return defineCommand({
    name,
    description,
    input: Type.Object({ [key]: Name }, { additionalProperties: false }),
    output: Type.Object({ [key]: Type.String(), ...Removed.properties }),
    effects: "write",
    starts: "run",
    ...FOR_AUTHORS,
    run: async (input, context) => {
      const named = String(input[key]);
      const removed = await removeUnread(context, { name: named, noun }, async () =>
        files(context.repoDir, named),
      );
      return { result: { [key]: named, ...removed } };
    },
  });
}

/** What a kind brings: its drafts, preview, publish, and remove. */
interface Removable<D extends object, F extends Writes> {
  readonly kept: CheckedKind;
  readonly preview: DraftStep;
  readonly publishing: Publishing<D, F>;
  readonly removal: Removal;
}

/**
 * A model's, a snapshot's, or a seed's kind of the draft.* commands, with publishStep as its
 * publish, and its remove command, named and committed as its publish is.
 */
export function removableKind<D extends object, F extends Writes>(
  kind: Removable<D, F>,
): {
  kind: CheckedKind;
  remove: Command;
} {
  const { kept, preview, publishing, removal } = kind;
  return {
    kind: { ...kept, preview, publish: publishStep(publishing) },
    remove: removeCommand(publishing, removal),
  };
}
