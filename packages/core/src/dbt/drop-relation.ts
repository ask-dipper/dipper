// Removes an unread dbt relation and starts its table cleanup after the repo commit.
import Type, { type Static } from "typebox";
import { withRepoChange } from "../change-repo.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { dropAfter } from "../loads/drops.ts";
import { LoadRun } from "../loads/runner.ts";
import { isRead, namedReaders, readersOf, type Readers as Read } from "./uses.ts";

/** What a remove returns beside the name. */
export const Removed = Type.Object({
  files: Type.Array(Type.String(), { description: "The files the commit changed or removed." }),
  drop: Type.Optional(LoadRun),
  dropProblem: Type.Optional(
    Type.String({ description: "Why dbt_model_drop didn't start, when it didn't." }),
  ),
});

/** One file a remove changes: its new text, or undefined when it goes. */
export interface Removing {
  readonly file: string;
  readonly text: string | undefined;
}

/**
 * Removes a model, a snapshot, or a seed, committed as the person, unless a model, a snapshot, or a
 * cube reads it. Once it's committed, Pipelines' dbt_model_drop deletes its table.
 */
export async function removeUnread(
  context: Context,
  { name, noun }: { readonly name: string; readonly noun: string },
  planned: () => Promise<readonly Removing[]>,
): Promise<Static<typeof Removed>> {
  const files = await withRepoChange(context, async (change) => {
    const readers: Read = await readersOf(context.repoDir, name);
    if (isRead(readers)) {
      throw new CommandError(
        "conflict",
        `${name} is read by ${namedReaders(readers)}, so it can't be removed. Change those first.`,
      );
    }
    const [first, ...also] = await planned();
    if (first === undefined) {
      throw new CommandError("not_found", `The dbt project has no ${noun} named ${name}.`);
    }
    return change(first.file, () => ({
      text: first.text,
      message: `Remove ${noun} ${name}`,
      result: [first, ...also].map(({ file }) => file),
      also,
    }));
  });
  return { files, ...(await dropAfter(context, DROPS.modelTable, name)) };
}
