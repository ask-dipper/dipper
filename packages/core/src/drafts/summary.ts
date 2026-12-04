// What a draft changes, in one sentence, for whoever is asked to allow its publish
// (concept/commands.md, "The in-app agent asks before a write").
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { isVersion } from "./store.ts";
import { changesSentence } from "./message.ts";
import { openDraft } from "./open.ts";
import { draftState, titlesIn } from "./state.ts";

/**
 * The changes in the app's draft at this version, in the words of the commit message publish
 * writes, such as: Add Revenue trend, change Margin. Undefined when the person can't open the
 * draft, when it has no changes, or when it is no longer at that version: a publish that names
 * the version is then refused, so there is nothing to say goes live.
 */
export async function draftSummary(
  context: Context,
  id: string,
  version: number,
): Promise<string | undefined> {
  try {
    const opened = await openDraft(context, id, { change: false });
    const { draft } = opened.stored;
    if (draft === undefined || !isVersion(opened.stored, version)) {
      return undefined;
    }
    const state = draftState(draft, opened.text, context.weekStart);
    const titleOf = titlesIn(state.published, state.app);
    return changesSentence(draft.entries, titleOf, opened.text === undefined);
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}
