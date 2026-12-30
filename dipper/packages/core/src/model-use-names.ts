// How Dipper names what uses a metric (concept/metrics.md#changing-or-removing-one), a function, or a
// shared component: a thing the person can open by its name, and any other as a count that carries no ID, title, or
// owner.
import { canSee } from "./apps/permissions.ts";
import { readApp } from "./apps/files.ts";
import { isRoutineKey, personOf } from "./access/person.ts";
import type { Context } from "./command.ts";
import { appsDrawnBy } from "./apps/components/users.ts";
import { usersOf } from "./apps/functions.ts";
import { canSeeEvent } from "./events/file.ts";
import type { EventBody } from "./events/document.ts";
import { readHub, seen } from "./hubs/files.ts";
import { canRead } from "./library/audience.ts";
import { repoText } from "./repo/files.ts";
import type { StoredRoutine } from "./routines/schema.ts";
import { skillFile } from "./skills/file.ts";
import type { PersonalSkill } from "./skills/personal-schema.ts";
import { isFor, readSkills } from "./skills/repo.ts";
import { canReadTerm, checkTerm, termFile } from "./terms/file.ts";

type FolderNoun = "app" | "hub" | "skill";

/** One thing that uses a metric: in words, or as its kind when the person can't open it. */
export type Use =
  | { readonly words: string }
  | { readonly hidden: FolderNoun | "app draft" | "event" | "routine" | "personal skill" | "term" };

/** Names first, then counts: "2 routines you can't open", "one app you can't open". */
export function useWords(uses: readonly Use[]): string[] {
  const counts = new Map<string, number>();
  const named = uses.flatMap((use) => {
    if ("words" in use) {
      return [use.words];
    }
    counts.set(use.hidden, (counts.get(use.hidden) ?? 0) + 1);
    return [];
  });
  return [
    ...named,
    ...[...counts].map(([noun, count]) =>
      count === 1 ? `one ${noun} you can't open` : `${String(count)} ${noun}s you can't open`,
    ),
  ];
}

// An app, hub, or skill whose file has problems is still named, so a person finds what to fix. One
// with no main file isn't, since nothing says who may open it.
const MAY_NAME: Record<FolderNoun, (context: Context, id: string) => Promise<boolean>> = {
  app: async (context, id) => {
    const checked = await readApp(context.repoDir, id, context.weekStart);
    return checked !== undefined && (!checked.ok || canSee(checked.app, context.person));
  },
  hub: async (context, id) => {
    const checked = await readHub(context.repoDir, id, context.weekStart);
    return checked !== undefined && (!checked.ok || seen(context, checked.hub));
  },
  skill: async (context, id) => {
    if ((await repoText(context.repoDir, skillFile(id))) === undefined) {
      return false;
    }
    const { skills } = await readSkills(context.repoDir);
    const skill = skills.find(({ folder }) => folder === id)?.checked.skill;
    return skill === undefined || isFor(skill, context.person);
  },
};

/** The app, hub, or skill of the client repo, by its name when the person can open it. */
export async function folderUse(context: Context, noun: FolderNoun, id: string): Promise<Use> {
  return (await MAY_NAME[noun](context, id)) ? { words: `the ${noun} ${id}` } : { hidden: noun };
}

/** The routines whose check copied a dataset the function works out (concept/alerts.md#from-a-component). */
async function checksOn(context: Context, name: string): Promise<Use[]> {
  const routines = (await context.routines?.list()) ?? [];
  return routines
    .filter(({ check }) =>
      Object.values(check?.data?.datasets ?? {}).some(
        (dataset) => dataset.source === "function" && dataset.function === name,
      ),
    )
    .map((routine) => routineUse(context, routine));
}

/**
 * What uses the published function: each function by its name, and the apps and alerts the person
 * can't open as a count, one for each app however many of its functions use it.
 */
export async function functionUserNames(context: Context, name: string): Promise<string[]> {
  const [users, checks] = await Promise.all([usersOf(context, name), checksOn(context, name)]);
  const apps = new Set(users.flatMap(({ app }) => app ?? []));
  const uses = await Promise.all(
    [...apps].map(async (app) => [app, await folderUse(context, "app", app)] as const),
  );
  const hidden = new Map(uses.filter(([, use]) => "hidden" in use));
  const open = users.filter(({ app }) => app === undefined || !hidden.has(app));
  // Sorted, since the disk lists files in no set order.
  const names = open.map((user) => user.name).toSorted();
  return useWords([...names.map((words) => ({ words })), ...hidden.values(), ...checks]);
}

/** The apps drawn by the published component: each by its name, and those the person can't open as a count. */
export async function componentUserNames(context: Context, name: string): Promise<string[]> {
  const apps = await appsDrawnBy(context, name);
  const uses = await Promise.all(apps.map(async ({ id }) => folderUse(context, "app", id)));
  return useWords(uses);
}

/** A term, named to whoever may read it. One whose file has problems says nothing of who that is. */
export async function termUse(context: Context, id: string): Promise<Use> {
  const checked = checkTerm(id, (await repoText(context.repoDir, termFile(id))) ?? "");
  return "value" in checked && canReadTerm(context, checked.value)
    ? { words: `the term ${id}` }
    : { hidden: "term" };
}

/** An app's draft, named to whoever can see the app as published. */
export async function appDraftUse(context: Context, app: string): Promise<Use> {
  return (await MAY_NAME.app(context, app))
    ? { words: `the draft of the app ${app}` }
    : { hidden: "app draft" };
}

/** An event, named to whoever it is for. */
export const eventUse = (
  { person }: Pick<Context, "person">,
  slug: string,
  body: Pick<EventBody, "access" | "audience">,
): Use => (canSeeEvent(person, body) ? { words: `the event ${slug}` } : { hidden: "event" });

/** A routine, which its owner and admins may know of. */
export function routineUse(
  context: Context,
  { owner, name }: Pick<StoredRoutine, "owner" | "name">,
): Use {
  return owner === personOf(context) || context.person.admin
    ? { words: `${isRoutineKey(owner) ? "the workspace" : owner}'s routine "${name}"` }
    : { hidden: "routine" };
}

export const personalSkillUse = (context: Context, skill: PersonalSkill): Use =>
  canRead(context, skill)
    ? { words: `the personal skill "${skill.title}"` }
    : { hidden: "personal skill" };
