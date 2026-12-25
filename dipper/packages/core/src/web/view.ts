// Where view.open takes a person (concept/commands.md): each page's address, built in one place so
// the agent, the CLI, and search's actions agree on it. Browser code imports this module.
import Type from "typebox";

/** The web app's top-level pages: each page's view.open name, title, and base address. */
export const TOP_PAGES = [
  { id: "inbox", title: "Inbox", path: "/inbox" },
  { id: "home", title: "Home", path: "/" },
  { id: "apps", title: "Apps", path: "/apps" },
  { id: "metrics", title: "Metrics", path: "/metrics" },
  { id: "settings", title: "Settings", path: "/settings" },
  { id: "data-health", title: "Data health", path: "/data-health" },
  { id: "alerts", title: "Alerts", path: "/alerts" },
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

type PlainPageId = Exclude<TopPageId, "apps" | "metrics" | "alerts">;

/** A page in the web app. An app's input values come already written as its search. */
export type Destination =
  | { readonly page: PlainPageId }
  /** The Alerts page, or one alert's page. */
  | { readonly page: "alerts"; readonly alert?: string }
  /** One run of a workflow: its steps, and how each stands. */
  | { readonly page: "run"; readonly run: string }
  /** The orders to suppliers, or one of them. */
  | { readonly page: "orders"; readonly order?: string }
  | { readonly page: "apps"; readonly search?: string }
  | { readonly page: "metrics"; readonly metric?: string }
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

/** A page that needs an ID, or that takes a search. */
type OwnPath = Exclude<Destination, { readonly page: PlainPageId }>;

const isPlain = (to: Destination): to is Exclude<Destination, OwnPath> =>
  ["inbox", "home", "settings", "data-health"].includes(to.page);

function ownPath(to: OwnPath): string {
  switch (to.page) {
    case "apps":
      return withQuery("/apps", searching(to.search));
    case "app":
      return withQuery(`/apps${after("/", to.app)}`, to.search);
    case "hub":
      return withQuery(`/hubs${after("/", to.hub)}${after("/", to.app)}`, to.search);
    case "metrics":
      return `/metrics${after("#", to.metric)}`;
    case "alerts":
      return `/alerts${after("/", to.alert)}`;
    case "run":
      return `/runs${after("/", to.run)}`;
    case "orders":
      return `/orders${after("/", to.order)}`;
  }
}

/** The page's address, such as /apps?q=margin or /metrics#sales.net_revenue. */
export const pathOf = (to: Destination): string =>
  isPlain(to) ? topPage(to.page).path : ownPath(to);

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

/** Light, dark, or the computer's own setting, as each browser shows Dipper. */
const ViewMode = Type.Enum(["light", "dark", "system"], {
  description: "light, dark, or system, which follows the computer's setting.",
});

export const ModeSet = Type.Object({ mode: ViewMode });

/** The accent presets, in the order Appearance lists them. Coral is the default. */
export const ACCENTS = ["coral", "tangerine", "forest", "ocean", "grape", "graphite"] as const;

/** The accent color of the bird, focus rings, and small marks, as each browser shows Dipper. */
const ViewAccent = Type.Enum([...ACCENTS], {
  description: `One of the tested presets: ${ACCENTS.join(", ")}. Coral is the default.`,
});

export const AccentSet = Type.Object({ accent: ViewAccent });

/** What view.set chose: the mode, the accent, or both. A choice left out stays as it is. */
export const ViewSet = Type.Object({
  mode: Type.Optional(ViewMode),
  accent: Type.Optional(ViewAccent),
});
