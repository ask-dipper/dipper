// draft.publish for a kind whose draft becomes one file of the client repo: a function's or a
// workflow's. It commits the file as the person, if the draft is still the one they read.
import type { TProperties } from "typebox";
import Type from "typebox";
import type { Context } from "../command.ts";
import { namedVersion, type DraftStep } from "../drafts/kind.ts";
import { clearPublished, mustBeVersion, readDraft, type Drafts } from "../drafts/versioned.ts";
import { changeRepoFile } from "../model/change-repo.ts";

interface OneFile<D extends object> {
  readonly drafts: Drafts<D>;
  /** What the publish returns beside the file. */
  readonly planned: TProperties;
  readonly plan: (context: Context, definition: D) => Promise<object>;
  readonly file: (name: string) => string;
  readonly text: (definition: D) => string;
  /** Refuses one that couldn't run. */
  readonly check: (context: Context, definition: D) => Promise<void>;
}

export const publishesOneFile = <D extends object>(kind: OneFile<D>): DraftStep => ({
  output: Type.Object({ ...kind.planned, file: Type.String() }),
  run: async (call, context) => {
    const { drafts, plan, check, text } = kind;
    const kept = await readDraft(drafts, context, call.name);
    mustBeVersion(kept, namedVersion(call));
    const { definition } = kept;
    const name = drafts.nameOf(definition);
    const file = kind.file(name);
    return changeRepoFile(
      context,
      file,
      async (before) => {
        mustBeVersion(await readDraft(drafts, context, call.name), kept.version);
        await check(context, definition);
        return {
          text: text(definition),
          message: `${before === undefined ? "Add" : "Change"} ${drafts.noun} ${name}`,
          result: { ...(await plan(context, definition)), file },
        };
      },
      async (held) => {
        await clearPublished(drafts, context, kept, held);
      },
    );
  },
});
