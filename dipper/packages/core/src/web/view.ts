// Where view.open takes a person (concept/commands.md): each page's address, built in one place so
// the agent, the CLI, and search's actions agree on it. Browser code imports this module.
import Type from "typebox";

/** The web app's top-level pages: each page's view.open name, title, and base address. */
export const TOP_PAGES = [
  { id: "inbox", title: "Inbox", path: "/inbox" },
  { id: "home", title: "Home", path: "/" },
  { id: "apps", title: "Apps", path: "/apps" },
  { id: "metrics", title: "Metrics", path: "/metrics" },
  { id: "skills", title: "Skills", path: "/skills" },
  { id: "settings", title: "Settings", path: "/settings" },
  { id: "data-health", title: "Data health", path: "/data-health" },
  { id: "routines", title: "Routines", path: "/routines" },
  { id: "help", title: "Help", path: "/help" },
] as const;

export type TopPage = (typeof TOP_PAGES)[number];
export type TopPageId = TopPage["id"];

const TOP_PAGE_BY_ID: ReadonlyMap<string, TopPage> = new Map(
  TOP_PAGES.map((page) => [page.id, page]),
);

/** The top-level page with this ID. */
export function topPage(id: TopPageId): TopPage {
  const found = TOP_PAGE_BY_ID.get(id);
  if (found === undefined) {
    throw new Error(`Unknown top page: ${id}`);
  }
  return found;
}

/** The top-level page with this ID, or undefined when the ID names none. */
export function findTopPage(id: string): TopPage | undefined {
  return TOP_PAGE_BY_ID.get(id);
}

type PlainPageId = Exclude<TopPageId, "apps" | "metrics" | "skills" | "routines">;

/** A page in the web app. An app's input values come already written as its search. */
export type Destination =
  | { readonly page: PlainPageId }
  /** The Routines page, or one routine's page. */
  | { readonly page: "routines"; readonly routine?: string }
  | { readonly page: "apps"; readonly search?: string }
  | { readonly page: "metrics"; readonly metric?: string }
  | { readonly page: "skills"; readonly skill?: string }
  | { readonly page: "app"; readonly app: string; readonly search?: URLSearchParams }
  | {
      readonly page: "hub";
      readonly hub: string;
      /** The open tab's app. Without it, the hub opens on its first tab. */
      readonly app?: string;
      readonly search?: URLSearchParams;
    };

/** A path with its query, left off when empty. */
const withQuery = (path: string, query = new URLSearchParams()): string =>
  query.size === 0 ? path : `${path}?${query.toString()}`;

const searching = (words = ""): URLSearchParams | undefined =>
  words === "" ? undefined : new URLSearchParams({ q: words });

/** An optional ID after its mark, such as /weekly or #sales.net_revenue. */
const after = (mark: "/" | "#", id?: string): string =>
  id === undefined ? "" : `${mark}${encodeURIComponent(id)}`;

/** A top-level page's address, such as /apps?q=margin or /metrics#sales.net_revenue. */
function topPathOf(to: Exclude<Destination, { readonly page: "app" | "hub" }>): string {
  switch (to.page) {
    case "apps":
      return withQuery("/apps", searching(to.search));
    case "metrics":
      return `/metrics${after("#", to.metric)}`;
    case "skills":
      return `/skills${after("#", to.skill)}`;
    case "routines":
      return `/routines${after("/", to.routine)}`;
    case "inbox":
    case "home":
    case "settings":
    case "data-health":
    case "help":
      return topPage(to.page).path;
  }
}

/** The page's address: a top-level page's, an app's, or a hub's. */
export function pathOf(to: Destination): string {
  if (to.page === "app") {
    return withQuery(`/apps${after("/", to.app)}`, to.search);
  }
  if (to.page === "hub") {
    return withQuery(`/hubs${after("/", to.hub)}${after("/", to.app)}`, to.search);
  }
  return topPathOf(to);
}

export const ViewOpened = Type.Object({
  title: Type.String({ description: "The page's title, such as Weekly sales." }),
  path: Type.String({ description: "The page's address in the web app." }),
  url: Type.Optional(
    Type.String({ description: "The full link, when Dipper knows its web address." }),
  ),
  app: Type.Optional(
    Type.String({ description: "The app opened, on an app's page or a hub's tab." }),
  ),
  hub: Type.Optional(Type.String({ description: "The hub opened, on a hub's page." })),
  inputs: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description: "The input values set, or on a hub's page its filter values.",
    }),
  ),
});
