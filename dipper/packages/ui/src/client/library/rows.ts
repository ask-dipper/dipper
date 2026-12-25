// The rows a quick filter and a search leave, in the order the Apps page lists them: hubs and apps
// together, in the order the person picked, or else A to Z, except Recently opened, which puts the
// app the person opened last first (concept/interface.md).
import { type AppSummary, type HubSummary, type RecentApp, matchScore } from "@dipper/core/browser";
import type { LibraryView, QuickFilter } from "./view.ts";

/** One row of the list: an app, or a hub, which holds apps and opens as a page of its own. */
export type Item =
  | { readonly kind: "app"; readonly app: AppSummary }
  | { readonly kind: "hub"; readonly hub: HubSummary };

/** A folder of apps, which is only the name they share (concept/apps.md#folders). */
export interface Folder {
  readonly kind: "folder";
  /** The name in one case, so a folder typed two ways is one folder. */
  readonly key: string;
  readonly name: string;
  readonly apps: readonly AppSummary[];
}

/** What the person's own marks say about each row. Pins and opens are missing until they load. */
export interface Marks {
  /** Who is viewing, whose apps are Mine. */
  readonly email: string | null;
  readonly pinned?: ReadonlySet<string>;
  /** The pinned hubs, apart from the apps, since a hub's id may be an app's too. */
  readonly pinnedHubs?: ReadonlySet<string>;
  /** The apps the person opened lately, with when. Opening a hub isn't recorded. */
  readonly opened?: readonly RecentApp[] | undefined;
}

/**
 * The search scorer also matches letters scattered across a long description, such as "rate" in
 * "Revenue, orders, and returns for the last…". Those score under this, and its words over it.
 * Titles match as search's do, at any score.
 */
const DESCRIPTION_FLOOR = 0.2;

/** What a row says of its app or hub, which share these. */
export const summaryOf = (item: Item): AppSummary | HubSummary =>
  item.kind === "app" ? item.app : item.hub;

/** The row's app, or undefined for a hub, which has no owner or draft. */
const appOf = (item: Item): AppSummary | undefined => (item.kind === "app" ? item.app : undefined);

/** A row's key. A hub's id may be an app's too, so the kind is part of it. */
export const keyOf = (item: Item): string => `${item.kind}:${summaryOf(item).id}`;

/** Every hub and app as one list's rows. */
export function itemsOf(apps: readonly AppSummary[], hubs: readonly HubSummary[]): Item[] {
  return [
    ...hubs.map((hub): Item => ({ kind: "hub", hub })),
    ...apps.map((app): Item => ({ kind: "app", app })),
  ];
}

const byName = new Intl.Collator("en-US", { sensitivity: "base" }).compare;

function isOwner(item: Item, email: string | null): boolean {
  return email !== null && appOf(item)?.owner?.toLowerCase() === email.toLowerCase();
}

export function isPinned(item: Item, marks: Pick<Marks, "pinned" | "pinnedHubs">): boolean {
  const pins = item.kind === "app" ? marks.pinned : marks.pinnedHubs;
  return pins?.has(summaryOf(item).id) === true;
}

function matches(item: Item, query: string): boolean {
  const { title, description } = summaryOf(item);
  const folder = appOf(item)?.folder;
  return (
    matchScore(title, query) > 0 ||
    (folder !== undefined && matchScore(folder, query) > 0) ||
    (description !== undefined && matchScore(description, query) >= DESCRIPTION_FLOOR)
  );
}

/** The apps the person opened, the one they opened last first. */
function byOpened(items: readonly Item[], opened: readonly RecentApp[]): Item[] {
  const byId = new Map(items.flatMap((item) => (item.kind === "app" ? [[item.app.id, item]] : [])));
  // app.recent already returns the most recently opened app first.
  return opened.flatMap(({ id }) => byId.get(id) ?? []);
}

/** The filter's hubs and apps, in no order. Recently opened holds the apps the person opened. */
function kept(items: readonly Item[], filter: QuickFilter, marks: Marks): readonly Item[] {
  switch (filter) {
    case "all":
      return items;
    case "pinned":
      return items.filter((item) => isPinned(item, marks));
    case "mine":
      return items.filter((item) => isOwner(item, marks.email));
    case "drafts":
      return items.filter((item) => appOf(item)?.draft !== undefined);
    case "recent":
      return byOpened(items, marks.opened ?? []);
  }
}

/** The rows to list: the filter's hubs and apps that match the search, in the view's order. */
export function rowsOf(
  items: readonly Item[],
  view: Pick<LibraryView, "filter" | "query" | "sort">,
  marks: Marks,
): readonly Item[] {
  const keptRows = kept(items, view.filter, marks);
  const query = view.query.trim();
  const rows = query === "" ? keptRows : keptRows.filter((item) => matches(item, query));
  if (view.filter === "recent") {
    return rows;
  }
  const date = view.sort?.date;
  return rows.toSorted((a, b) => {
    const left = summaryOf(a);
    const right = summaryOf(b);
    const newest = date ? Date.parse(right[date]) - Date.parse(left[date]) : 0;
    return (
      newest ||
      byName(left.title, right.title) ||
      b.kind.localeCompare(a.kind) ||
      left.id.localeCompare(right.id)
    );
  });
}

/** Folders come first, A–Z. Apps inside them keep the selected order. */
export function foldersOf(rows: readonly Item[]): (Folder | Item)[] {
  const folders = new Map<string, { name: string; apps: AppSummary[] }>();
  const loose: Item[] = [];
  for (const row of rows) {
    const app = appOf(row);
    if (app?.folder === undefined) {
      loose.push(row);
      continue;
    }
    const key = app.folder.toLowerCase();
    const folder = folders.get(key) ?? { name: app.folder, apps: [] };
    folder.apps.push(app);
    // Of two spellings, the capitalized one shows, whatever order the list is in.
    folder.name = app.folder < folder.name ? app.folder : folder.name;
    folders.set(key, folder);
  }
  const gathered = [...folders].map(([key, { name, apps }]): Folder => ({
    kind: "folder",
    key,
    name,
    apps,
  }));
  gathered.sort((a, b) => byName(a.name, b.name));
  return [...gathered, ...loose];
}

/** How many rows each filter holds, for the counts beside them. Missing until its marks load. */
export function countsOf(
  items: readonly Item[],
  marks: Marks,
): Partial<Record<QuickFilter, number>> {
  const count = (filter: QuickFilter): number => kept(items, filter, marks).length;
  return {
    all: items.length,
    ...(marks.pinned === undefined ? {} : { pinned: count("pinned") }),
    ...(marks.opened === undefined ? {} : { recent: count("recent") }),
    mine: count("mine"),
    drafts: count("drafts"),
  };
}
