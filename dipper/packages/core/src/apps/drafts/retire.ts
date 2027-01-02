// A private app that was never published is its owner's by the email in its draft alone, so it needs
// taking from them when they leave, as clearing `owner` does for a published one (access-leavers.ts).
import { App } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { personKey } from "../../access/person.ts";
import { stale } from "../../drafts/store.ts";
import { editYaml, type KeyChange } from "../edit.ts";
import type { AppDraftStore, DraftBody } from "./schema.ts";

const Access = Type.Object({ access: Type.Required(App).properties.access });

/** The owner an app file names, or undefined when it names none or can't be read. */
function ownerOf(text: string): string | undefined {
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

/** Who the app file names beside its groups, or undefined when it names nobody or can't be read. */
function accessOf(text: string): App["access"] {
  try {
    const parsed: unknown = parse(text);
    return Value.Check(Access, parsed) ? parsed.access : undefined;
  } catch {
    return undefined;
  }
}

/** What to change so the app file no longer shares it with the person by name. */
function unshared(text: string, person: string): KeyChange[] {
  const { people = [], ...access } = accessOf(text) ?? {};
  const kept = people.filter(({ email }) => personKey(email) !== person);
  if (kept.length === people.length) {
    return [];
  }
  const value = { visibility: "restricted" as const, ...access };
  return [{ key: "access", value: kept.length === 0 ? value : { ...value, people: kept } }];
}

/** The app file without the person as its owner or among the people it is shared with. */
export function disowned(text: string, person: string): string {
  const owner = ownerOf(text);
  const owned = owner !== undefined && personKey(owner) === person;
  const changes = [...(owned ? [{ key: "owner" }] : []), ...unshared(text, person)];
  return changes.length === 0 ? text : editYaml(text, changes);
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
