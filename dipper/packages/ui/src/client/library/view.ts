// What the Apps page shows: the rail's pick, the quick filter, the search, and the sort. They live
// in the address, such as /apps?filter=pinned&q=pulse&sort=updated-desc, so a link reproduces the
// list and Back undoes a click.
import { useEffect, useState } from "react";
import { navigate, useSearch } from "../navigation/router.tsx";

/** The rail's pick: every app and hub, one hub's apps, or the archive, which only editors see. */
export type Place =
  | { readonly kind: "all" }
  | { readonly kind: "hub"; readonly id: string }
  | { readonly kind: "archived" };

export const samePlace = (a: Place, b: Place): boolean =>
  a.kind === b.kind && (a.kind !== "hub" || b.kind !== "hub" || a.id === b.id);

/**
 * The quick filters over the list. Mine and Drafts are for editors, who make apps and see their
 * drafts.
 */
export type QuickFilter = "all" | "pinned" | "recent" | "mine" | "drafts";

/** The orders a person can pick for the list: by last update, by creation, or by name. */
export type Sort =
  "updated-desc" | "updated-asc" | "created-desc" | "created-asc" | "title-asc" | "title-desc";

/** The order the list is in: a picked one, or by last opened, which only Recently opened has. */
export type Order = Sort | "opened";

export interface LibraryView {
  readonly place: Place;
  readonly filter: QuickFilter;
  readonly query: string;
  /** The order the person picked. Unset, each filter keeps its own: see `orderOf`. */
  readonly sort?: Sort | undefined;
}

/** The order of the list: the picked one, or else last opened for Recently opened, and A to Z. */
export function orderOf({ filter, sort }: Pick<LibraryView, "filter" | "sort">): Order {
  return sort ?? (filter === "recent" ? "opened" : "title-asc");
}

/** The view in the picked order. The filter's own order is left unset, so the address stays plain. */
export function sorted(view: LibraryView, order: Order): LibraryView {
  const { sort: _sort, ...rest } = view;
  return order === orderOf(rest) ? rest : { ...rest, sort: order === "opened" ? undefined : order };
}

const PATH = "/apps";
const FILTERS: readonly QuickFilter[] = ["all", "pinned", "recent", "mine", "drafts"];
/** Viewers don't make apps or see drafts, so these are for editors. */
export const EDITOR_FILTERS: ReadonlySet<QuickFilter> = new Set(["mine", "drafts"]);
const SORTS: readonly Sort[] = [
  "updated-desc",
  "updated-asc",
  "created-desc",
  "created-asc",
  "title-asc",
  "title-desc",
];

function placeOf(params: URLSearchParams, editor: boolean): Place {
  const hub = params.get("hub");
  if (hub !== null && hub !== "") {
    return { kind: "hub", id: hub };
  }
  return params.get("show") === "archived" && editor ? { kind: "archived" } : { kind: "all" };
}

function filterOf(name: string | null, editor: boolean): QuickFilter {
  const filter = FILTERS.find((known) => known === name) ?? "all";
  return EDITOR_FILTERS.has(filter) && !editor ? "all" : filter;
}

/**
 * The view an address's query asks for. What a viewer can't see, and what the page doesn't know,
 * reads as every app. The archive and a hub have no filters or search.
 */
function viewOf(search: string, editor: boolean): LibraryView {
  const params = new URLSearchParams(search);
  const place = placeOf(params, editor);
  if (place.kind === "archived" || place.kind === "hub") {
    return { place, filter: "all", query: "" };
  }
  const view = {
    place,
    filter: filterOf(params.get("filter"), editor),
    query: params.get("q") ?? "",
  };
  const name = params.get("sort");
  const sort = SORTS.find((known) => known === name);
  return sort === undefined ? view : sorted(view, sort);
}

/** The address of a view. Every app with no filter or search is plain /apps. */
export function hrefOf({ place, filter, query, sort }: LibraryView): string {
  const params = new URLSearchParams();
  if (place.kind === "hub") {
    params.set("hub", place.id);
  } else if (place.kind !== "all") {
    params.set("show", place.kind);
  }
  if (filter !== "all") {
    params.set("filter", filter);
  }
  if (query !== "") {
    params.set("q", query);
  }
  if (sort !== undefined) {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search === "" ? PATH : `${PATH}?${search}`;
}

/** How a change reaches the address: a new history entry, or in place, as typing does. */
export type ChangeView = (next: LibraryView, options?: { readonly replace?: boolean }) => void;

const change: ChangeView = (next, options = {}) => {
  navigate(hrefOf(next), options);
};

/** The list updates as the person types, but writes its address only once they pause. */
const SEARCH_WAIT_MS = 350;

export function useLibraryView(
  editor: boolean,
): [LibraryView, ChangeView, (query: string) => void] {
  const address = useSearch();
  const view = viewOf(address, editor);
  const [typed, setTyped] = useState({ address, query: view.query });
  if (typed.address !== address) {
    setTyped({ address, query: view.query });
  }
  const query = typed.address === address ? typed.query : view.query;
  const shown = { ...view, query };
  const next = query === view.query ? undefined : hrefOf(shown);
  useEffect(() => {
    if (next === undefined) {
      return undefined;
    }
    const from = window.location.href;
    const timer = setTimeout(() => {
      if (window.location.href === from) {
        navigate(next, { replace: true });
      }
    }, SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [address, next]);
  return [
    shown,
    change,
    (value) => {
      setTyped({ address, query: value });
    },
  ];
}
