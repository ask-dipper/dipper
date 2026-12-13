// A small router: a table of routes, the browser's address as the only state, and links that
// change the page without loading it again, so the top bar stays put.
//
// To add a page, add a route to routes.tsx. To move between pages, render a <Link> or call
// navigate().
import type { ReactNode } from "react";

export { beforePageChange, Link, navigate, useHash, usePathname, useSearch } from "./location.tsx";

/** The values of a path's ":name" parts, such as { id: "weekly-sales" } for "/apps/:id". */
type Params = Readonly<Record<string, string>>;

export interface Route {
  /** The path, whose ":name" parts match any one segment, such as "/apps/:id". */
  readonly path: string;
  readonly page: (params: Params) => ReactNode;
  /** The top bar link this page lights up, if one. */
  readonly current?: "home" | "apps" | "discover" | undefined;
}

export interface Match {
  readonly route: Route;
  readonly params: Params;
}

const segments = (path: string): string[] => path.split("/").filter((part) => part !== "");

function decoded(part: string): string | undefined {
  try {
    return decodeURIComponent(part);
  } catch {
    // A stray "%" in the address, which matches no page.
    return undefined;
  }
}

function paramsOf(route: Route, parts: readonly string[]): Params | undefined {
  const pattern = segments(route.path);
  if (pattern.length !== parts.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [index, expected] of pattern.entries()) {
    const part = decoded(parts[index] ?? "");
    if (part === undefined || (!expected.startsWith(":") && expected !== part)) {
      return undefined;
    }
    if (expected.startsWith(":")) {
      params[expected.slice(1)] = part;
    }
  }
  return params;
}

/** The first route whose path fits, with its params. A slash at the end doesn't matter. */
export function matchRoute(routes: readonly Route[], pathname: string): Match | undefined {
  const parts = segments(pathname);
  for (const route of routes) {
    const params = paramsOf(route, parts);
    if (params !== undefined) {
      return { route, params };
    }
  }
  return undefined;
}
