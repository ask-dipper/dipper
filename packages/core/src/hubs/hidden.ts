// A hub's apps the person can't see (concept/apps.md#hubs). hub.get leaves them out of the list an
// editor changes, and hub.save keeps them where the file had them, so an editor who sees part of a
// hub changes only that part and learns nothing of the rest.
import type { Checked } from "../apps/check.ts";
import { readApp } from "../apps/files.ts";
import { canSee } from "../apps/permissions.ts";
import type { Context } from "../command.ts";
import { appOf } from "./check.ts";
import type { Hub, HubApp } from "./schema.ts";

/** Each entry's app as its file reads. Undefined for an app that is missing. */
async function readEntries(
  context: Context,
  apps: readonly HubApp[],
): Promise<(Checked | undefined)[]> {
  return Promise.all(
    apps.map(async (entry) => readApp(context.repoDir, appOf(entry), context.weekStart)),
  );
}

/**
 * An app that exists but the person can't open: one hidden from them, or one with problems, which
 * app.get answers as missing too. A missing app is a problem dipper validate names, not a secret.
 */
function isHidden(checked: Checked | undefined, context: Context): boolean {
  return checked !== undefined && !(checked.ok && canSee(checked.app, context.person));
}

/** The hub's entries for apps the person can see, and how many others it holds. */
export async function seenEntries(
  context: Context,
  hub: Hub,
): Promise<{ apps: HubApp[]; hidden: number }> {
  const read = await readEntries(context, hub.apps);
  const apps = hub.apps.filter((_entry, i) => !isHidden(read[i], context));
  return { apps, hidden: hub.apps.length - apps.length };
}

/** The ids among the apps that are missing, or hidden from the person, in order. */
export async function unseenIds(context: Context, apps: readonly HubApp[]): Promise<string[]> {
  const read = await readEntries(context, apps);
  return apps.flatMap((entry, i) => {
    const checked = read[i];
    return checked === undefined || isHidden(checked, context) ? [appOf(entry)] : [];
  });
}

/** The ids among the apps that are hidden from the person. */
export async function hiddenIds(context: Context, apps: readonly HubApp[]): Promise<string[]> {
  const read = await readEntries(context, apps);
  return apps.flatMap((entry, i) => (isHidden(read[i], context) ? [appOf(entry)] : []));
}

/**
 * The saved hub's apps: the caller's, with each of the stored hub's apps hidden from them kept
 * after the app it followed, or first when it led the list. Where that app is gone from the
 * caller's list, it follows the one before it.
 */
export function keepHidden(
  stored: readonly HubApp[],
  hidden: ReadonlySet<string>,
  apps: readonly HubApp[],
): HubApp[] {
  const kept = new Set(apps.map(appOf));
  const after = new Map<string | undefined, HubApp[]>();
  let anchor: string | undefined;
  for (const entry of stored) {
    const id = appOf(entry);
    if (hidden.has(id)) {
      after.set(anchor, [...(after.get(anchor) ?? []), entry]);
    } else if (kept.has(id)) {
      anchor = id;
    }
  }
  return [
    ...(after.get(undefined) ?? []),
    ...apps.flatMap((entry) => [entry, ...(after.get(appOf(entry)) ?? [])]),
  ];
}

/**
 * Each filter's name and type, in order: what decides how the filters meet an app's inputs. The
 * first of two filters on one input takes it.
 */
function filterTypes(hub: Hub): string {
  return JSON.stringify(
    Object.entries(hub.filters ?? {}).map(([name, filter]) => [
      name,
      filter.type,
      filter.type === "select" && filter.multiple === true,
    ]),
  );
}

/**
 * What a save refuses where the hub holds apps the person can't see: a change to its filters'
 * names or types, which could break how they fit those apps. The rule rests only on how many apps
 * are hidden, so a refusal says nothing about the hidden apps' inputs.
 */
export function hiddenProblems({
  stored,
  saved,
  hidden,
}: {
  stored: Hub;
  saved: Hub;
  hidden: ReadonlySet<string>;
}): string[] {
  if (hidden.size === 0 || filterTypes(stored) === filterTypes(saved)) {
    return [];
  }
  const apps = hidden.size === 1 ? "1 app" : `${String(hidden.size)} apps`;
  return [
    `The hub holds ${apps} you can't see, so its filters keep their names, types, and order. You can change their defaults and options.`,
  ];
}
