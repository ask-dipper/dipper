import { type LibraryApp, type LibraryHub, libraryApps, libraryHubs } from "@/data/library";

/** What the left rail picked: every app, one hub, apps in no hub, or the archive. */
export type Scope = "all" | "none" | "archived" | { hub: string };
export type QuickFilter = "all" | "pinned" | "mine" | "recent" | "drafts";

export const liveHubs = libraryHubs.filter((h) => !h.archived);
export const archivedHubs = libraryHubs.filter((h) => h.archived);
export const hubOf = (scope: Scope): LibraryHub | undefined =>
  typeof scope === "object" ? libraryHubs.find((h) => h.id === scope.hub) : undefined;

const live = libraryApps.filter((a) => !a.archived);
const inAnyHub = new Set(liveHubs.flatMap((h) => h.apps));

/** Apps in the scope, in their natural order: a hub's tab order, otherwise A–Z. Includes new drafts. */
function scoped(scope: Scope): LibraryApp[] {
  if (scope === "archived") return libraryApps.filter((a) => a.archived);
  const hub = hubOf(scope);
  if (hub) return hub.apps.flatMap((id) => live.filter((a) => a.id === id));
  const apps = scope === "none" ? live.filter((a) => !inAnyHub.has(a.id)) : live;
  return [...apps].sort((a, b) => a.title.localeCompare(b.title));
}

const tests: Record<QuickFilter, (a: LibraryApp) => boolean> = {
  // A draft that was never published shows only under Drafts.
  all: (a) => a.draft !== "new",
  pinned: (a) => Boolean(a.pinned),
  mine: (a) => Boolean(a.mine),
  recent: (a) => Boolean(a.opened),
  drafts: (a) => Boolean(a.draft),
};

export function countsFor(scope: Scope): Record<QuickFilter, number> {
  const apps = scoped(scope);
  const count = (f: QuickFilter) => apps.filter(tests[f]).length;
  return { all: count("all"), pinned: count("pinned"), mine: count("mine"), recent: count("recent"), drafts: count("drafts") };
}

/** The rows to show: scope, then quick filter, then search over titles and descriptions. */
export function appsFor(scope: Scope, filter: QuickFilter, query: string): LibraryApp[] {
  const q = query.trim().toLowerCase();
  const apps = scoped(scope).filter(
    (a) => (scope === "archived" || tests[filter](a)) && (!q || `${a.title} ${a.description}`.toLowerCase().includes(q)),
  );
  return filter === "recent" ? apps.sort((a, b) => (a.opened?.[0] ?? 0) - (b.opened?.[0] ?? 0)) : apps;
}

/** Rail counts: published apps in each place. */
export const railCount = (scope: Scope) => countsFor(scope).all;
