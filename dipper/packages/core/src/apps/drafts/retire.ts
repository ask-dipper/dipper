// A private app that was never published is its owner's by the email in its draft alone, so it needs
// taking from them when they leave, as clearing `owner` does for a published one (access-leavers.ts).
import { parse } from "yaml";
import { personKey } from "../../access/person.ts";
import { stale } from "../../drafts/store.ts";
import { editYaml } from "../edit.ts";
import type { AppDraftStore, DraftBody } from "./schema.ts";

/** The owner an app file names, or undefined when it names none or can't be read. */
export function ownerOf(text: string): string | undefined {
  try {
    const parsed: unknown = parse(text);
    if (typeof parsed === "object" && parsed !== null && "owner" in parsed) {
      return typeof parsed.owner === "string" ? parsed.owner : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** The app file without its owner, when that is the person. */
function disowned(text: string, person: string): string {
  const owner = ownerOf(text);
  return owner !== undefined && personKey(owner) === person
    ? editYaml(text, [{ key: "owner" }])
    : text;
}

/** The draft as nobody's, with the person's changes in it under the other name. */
function retired(draft: DraftBody, person: string, former: string): DraftBody {
  const nameOf = (email: string): string => (personKey(email) === person ? former : email);
  const { custom } = draft;
  return {
    ...draft,
    base: { ...draft.base, text: disowned(draft.base.text, person) },
    entries: draft.entries.map((entry) => ({ ...entry, by: nameOf(entry.by) })),
    ...(custom === undefined
      ? {}
      : {
          custom: {
            ...custom,
            appYaml: disowned(custom.appYaml, person),
            changes: custom.changes.map((change) => ({ ...change, by: nameOf(change.by) })),
          },
        }),
    createdBy: nameOf(draft.createdBy),
  };
}

/**
 * Leaves each app draft the person owned to admins alone, saying whose it was, so whoever has the
 * address next can't open it. Callers hold the client repo's write lock.
 */
export async function retireOwner(
  store: AppDraftStore | undefined,
  person: string,
  former: string,
): Promise<void> {
  for (const { version, ...draft } of (await store?.list()) ?? []) {
    const texts = [draft.base.text, draft.custom?.appYaml ?? ""];
    if (texts.every((text) => disowned(text, person) === text)) {
      continue;
    }
    if ((await store?.update(draft.app, version, retired(draft, person, former))) === undefined) {
      throw stale(draft.app);
    }
  }
}
