// A hub's apps the person can't see (concept/apps.md#hubs). hub.get leaves them out of the list an
// editor changes, and hub.save keeps them where the file had them, so an editor who sees part of a
// hub changes only that part and learns nothing of the rest.
import { appOf } from "./check.ts";
import type { Hub, HubApp } from "./schema.ts";

/** The entries an editor may change and the count of the rest. */
export function seenEntries(
  entries: readonly HubApp[],
  hidden: ReadonlySet<string>,
): { apps: HubApp[]; hidden: number } {
  const apps = entries.filter((entry) => !hidden.has(appOf(entry)));
  return { apps, hidden: hidden.size };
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
