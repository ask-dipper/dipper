// The drafts of the workspace's functions (concept/functions.md#who-writes-them): one per name. An
// editor sees and changes their own, and whoever may publish sees them all.
import type { Context } from "../command.ts";
import { mayRun } from "../kernel/command.ts";
import { draftStorage, fits } from "../drafts/stores.ts";
import type { Drafts, Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { FunctionDraftBody, type FunctionDraft } from "./schema.ts";

declare module "../drafts/stores.ts" {
  interface DraftBodies {
    function: FunctionDraftBody;
  }
}

/** Who publishes a function for everyone: developers, admins, and Dipper's support account. */
export const FUNCTION_PUBLISHERS = {
  role: "developer",
  orAdmin: true,
  orSupport: true,
} as const;

/** Whether the person may read and change this draft. */
export const seesDraft = (context: Context, { by }: Pick<Kept<object>, "by">): boolean =>
  by === context.person.email || mayRun(context.person, FUNCTION_PUBLISHERS);

const storage = draftStorage("function", "function-drafts", fits(FunctionDraftBody));

/** The draft of this name, when there is one the person may see. */
export async function visibleDraft(
  context: Context,
  name: string,
): Promise<Kept<FunctionDraft> | undefined> {
  const stored = await storage.store(context)?.get(name);
  return stored?.draft !== undefined && seesDraft(context, stored.draft)
    ? { ...stored.draft, version: stored.version }
    : undefined;
}

export const FUNCTION_DRAFTS: Drafts<FunctionDraft> = {
  ...storage,
  nameOf: ({ name }) => name,
  beforeSave: async (context, name) => {
    const stored = await storage.store(context)?.get(name);
    if (stored?.draft !== undefined && !seesDraft(context, stored.draft)) {
      throw new CommandError(
        "forbidden",
        `Someone else is drafting ${name}. Save yours under another name with function.draft.`,
      );
    }
  },
};
