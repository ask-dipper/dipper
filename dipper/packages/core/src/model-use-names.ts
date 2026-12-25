// How Dipper names what uses a metric (concept/metrics.md#changing-or-removing-one), a function, or a
// shared component: a thing the person can open by its name, and any other as a count that carries no ID, title, or
// owner.
import type { Alert } from "./alerts/schema.ts";
import { canSee } from "./apps/permissions.ts";
import { readApp } from "./apps/files.ts";
import { personOf } from "./access/person.ts";
import type { Context } from "./command.ts";
import { appsDrawnBy } from "./apps/components/users.ts";
import { usersOf } from "./apps/functions.ts";
import { readHub, seen } from "./hubs/files.ts";
import { canRead } from "./library/audience.ts";
import { repoText } from "./repo/files.ts";
import type { StoredRoutine } from "./routines/schema.ts";
import { skillFile } from "./skills/file.ts";
import type { PersonalSkill } from "./skills/personal-schema.ts";
import { isFor, readSkills } from "./skills/repo.ts";
import { workflowsUsing } from "./workflows/files.ts";

type FolderNoun = "app" | "hub" | "skill";

/** One thing that uses a metric: in words, or as its kind when the person can't open it. */
export type Use =
  | { readonly words: string }
  | { readonly hidden: FolderNoun | "app draft" | "alert" | "routine" | "personal skill" };

/** Names first, then counts: "2 alerts you can't open", "one routine you can't open". */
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

const workflowWords = (name: string): string => `the workflow ${name}`;

/** What runs the published workflow: other workflows by name, and routines. */
export async function workflowUserNames(context: Context, name: string): Promise<string[]> {
  const task = `workflow:${name}`;
  const workflows = await workflowsUsing(context.repoDir, task);
  const routines = ((await context.routines?.list()) ?? []).filter(
    (routine) => routine.state !== "completed" && routine.task?.name === task,
  );
  return useWords([
    ...workflows.map((each) => ({ words: workflowWords(each) })),
    ...routines.map((routine) => ownedUse(context, "routine", routine)),
  ]);
}

/**
 * What uses the published function: each function by its name, and the apps the person can't open
 * as a count, one for each app however many of its functions use it.
 */
export async function functionUserNames(context: Context, name: string): Promise<string[]> {
  const users = await usersOf(context, name);
  const apps = new Set(users.flatMap(({ app }) => app ?? []));
  const uses = await Promise.all(
    [...apps].map(async (app) => [app, await folderUse(context, "app", app)] as const),
  );
  const hidden = new Map(uses.filter(([, use]) => "hidden" in use));
  const open = users.filter(({ app }) => app === undefined || !hidden.has(app));
  // Sorted, since the disk lists files in no set order.
  const names = [
    ...open.map((user) => user.name),
    ...(await workflowsUsing(context.repoDir, `function:${name}`)).map(workflowWords),
  ].toSorted();
  return useWords([...names.map((words) => ({ words })), ...hidden.values()]);
}

/** The apps drawn by the published component: each by its name, and those the person can't open as a count. */
export async function componentUserNames(context: Context, name: string): Promise<string[]> {
  const apps = await appsDrawnBy(context, name);
  const uses = await Promise.all(apps.map(async ({ id }) => folderUse(context, "app", id)));
  return useWords(uses);
}

/** An app's draft, named to whoever can see the app as published. */
export async function appDraftUse(context: Context, app: string): Promise<Use> {
  return (await MAY_NAME.app(context, app))
    ? { words: `the draft of the app ${app}` }
    : { hidden: "app draft" };
}

/** An alert or a routine, which its owner and admins can open. */
export function ownedUse(
  context: Context,
  noun: "alert" | "routine",
  { owner, name }: Pick<Alert | StoredRoutine, "owner" | "name">,
): Use {
  return owner === personOf(context) || context.person.admin
    ? { words: `${owner}'s ${noun} "${name}"` }
    : { hidden: noun };
}

export const personalSkillUse = (context: Context, skill: PersonalSkill): Use =>
  canRead(context, skill)
    ? { words: `the personal skill "${skill.title}"` }
    : { hidden: "personal skill" };
