// The apps a starter may name to open (concept/chat.md#starters): the person's pinned and recent
// apps, or any app they can see when they have neither. They come from the apps the chat reads
// once with the shell for its @ menu, so the names are ready when the chat first opens.
import type { AppSummary } from "@dipper/core/browser";
import { useMemo } from "react";
import { useChatCatalog } from "./chat-catalog.ts";

/** The ids of the person's pinned and recent apps. */
export interface Ids {
  readonly pinned: readonly string[];
  readonly recent: readonly string[];
}

type Listed = Pick<AppSummary, "id" | "title" | "archived">;

/** The titles of the person's pinned and recent apps, or of every app when they have neither. */
export function appsToOpen(apps: readonly Listed[], { pinned, recent }: Ids): readonly string[] {
  const live = apps.filter(({ archived }) => archived === undefined);
  const own = new Set([...pinned, ...recent]);
  const known = live.filter(({ id }) => own.has(id));
  return (known.length > 0 ? known : live).map(({ title }) => title);
}

/** None while the apps load, or when they fail to. */
export function useStarterApps(ids: Ids): readonly string[] {
  const { apps } = useChatCatalog().places;
  return useMemo(() => appsToOpen(apps, ids), [apps, ids]);
}
