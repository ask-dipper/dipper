// A hub's apps the person can't see (concept/apps.md#hubs). hub.get leaves them out of the list an
// editor changes, and hub.save keeps them where the file had them, so an editor who sees part of a
// hub changes only that part and learns nothing of the rest.
import type { Checked } from "../apps/check.ts";
import { canSee } from "../apps/permissions.ts";
import type { Context } from "../command.ts";
import { appOf, inputsOf } from "./check.ts";
import type { Hub, HubApp } from "./schema.ts";
import { bindTab, readTabApps } from "./tabs.ts";

/** An app that exists but is hidden from the person. A missing one is a problem, not a secret. */
function isHidden(checked: Checked | undefined, context: Context): boolean {
  return checked?.ok === true && !canSee(checked.app, context.person);
}

/** The hub's entries for apps the person can see, and how many others it holds. */
export async function seenEntries(
  context: Context,
  hub: Hub,
): Promise<{ apps: HubApp[]; hidden: number }> {
  const read = await readTabApps(context, hub);
  const apps = hub.apps.filter((_entry, i) => !isHidden(read[i], context));
  return { apps, hidden: hub.apps.length - apps.length };
}

/** The ids among the hub's apps that are hidden from the person. */
export async function hiddenIds(context: Context, hub: Hub): Promise<string[]> {
  const apps = await readTabApps(context, hub);
  return hub.apps.flatMap((entry, i) => (isHidden(apps[i], context) ? [appOf(entry)] : []));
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

/** Whether the hub's filters still fit the hidden app's entry: each it maps exists, and fits. */
function fits(hub: Hub, entry: HubApp, checked: Checked | undefined): boolean {
  const filters = hub.filters ?? {};
  const mapped = Object.keys(inputsOf(entry)).every((filter) => Object.hasOwn(filters, filter));
  return mapped && (checked?.ok !== true || bindTab(hub, entry, checked.app).problems.length === 0);
}

/**
 * What a save refuses about the apps hidden from the person, without naming them: a change to the
 * hub's filters that leaves one of them mapping a filter that is gone, or one of another type.
 */
export async function hiddenProblems(
  context: Context,
  hub: Hub,
  hidden: ReadonlySet<string>,
): Promise<string[]> {
  const read = await readTabApps(context, hub);
  const broken = hub.apps.filter(
    (entry, i) => hidden.has(appOf(entry)) && !fits(hub, entry, read[i]),
  ).length;
  if (broken === 0) {
    return [];
  }
  const apps = broken === 1 ? "1 app" : `${String(broken)} apps`;
  const use = broken === 1 ? "it uses" : "they use";
  return [
    `The change breaks how the hub's filters fit ${apps} in it that you can't see. Keep the filters ${use} as they are.`,
  ];
}
