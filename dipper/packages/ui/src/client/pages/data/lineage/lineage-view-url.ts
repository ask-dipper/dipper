// URL query helpers for the Data page's ?view=lineage state and cross-layer focus navigation.
import { useCallback, useState } from "react";
import { navigate, usePathname, useSearch } from "../../../navigation/router.tsx";

const VIEW_PARAM = "view";
const LINEAGE_VALUE = "lineage";

/** Whether the current URL query string asks for the lineage view. */
export function isLineageSearch(search: string): boolean {
  return new URLSearchParams(search).get(VIEW_PARAM) === LINEAGE_VALUE;
}

/** Appends `?view=lineage` to a relative Data-layer path while preserving any existing params. */
export function withLineageParam(href: string): string {
  const url = new URL(href, "http://localhost");
  url.searchParams.set(VIEW_PARAM, LINEAGE_VALUE);
  return `${url.pathname}${url.search}${url.hash}`;
}

function withoutLineageParam(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(VIEW_PARAM);
  const query = params.toString();
  return query === "" ? pathname : `${pathname}?${query}`;
}

/**
 * Coordinates a Data card's local view switch with `?view=lineage` in the address bar so
 * jumping across layers via Focus keeps the lineage view open and supports browser Back/Forward.
 */
export function useLineageView<T extends string>(
  defaultView: T,
  validNonLineage: readonly T[],
): readonly [T | "lineage", (next: T | "lineage") => void] {
  const pathname = usePathname();
  const search = useSearch();
  const urlLineage = isLineageSearch(search);
  const [picked, setPicked] = useState<T>(defaultView);
  const active = validNonLineage.includes(picked) ? picked : defaultView;
  const view: T | "lineage" = urlLineage ? "lineage" : active;

  const setView = useCallback(
    (next: T | "lineage") => {
      if (next === "lineage") {
        navigate(withLineageParam(`${pathname}${search}`), { replace: true });
        return;
      }
      setPicked(next);
      if (urlLineage) {
        navigate(withoutLineageParam(pathname, search), { replace: true });
      }
    },
    [pathname, search, urlLineage],
  );

  return [view, setView] as const;
}
