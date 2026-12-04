// The Apps page's archive, for editors: the archived apps, and what Restore brings back. A
// restored app leaves the archive and joins the rest without the page loading again. Hubs have no
// archive (concept/apps.md#hubs), so they pass through as they are.
import type { AppSummary, HubSummary } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { pendingActions } from "../data/action.ts";
import { useLoad, type Load } from "../data/load.ts";
import type { ArchivedItem } from "./archived.tsx";

export type ArchiveApi = Pick<Api, "listArchivedApps" | "restoreApp">;

interface Lists {
  readonly apps: readonly AppSummary[];
  readonly hubs: readonly HubSummary[];
}

export interface Archive extends Lists {
  readonly archived: Load<readonly ArchivedItem[]>;
  /** Brings one back. Rejects with the command's error. */
  readonly restore: (item: ArchivedItem) => Promise<void>;
  readonly restoring: ReadonlySet<string>;
  /** The one restored last. */
  readonly restored: ArchivedItem | undefined;
}

/** The list with what was restored: each in place of its earlier self, or at the end. */
function joined<T extends { readonly id: string }>(list: readonly T[], back: readonly T[]): T[] {
  const ids = new Set(back.map(({ id }) => id));
  return [...list.filter(({ id }) => !ids.has(id)), ...back];
}

interface Restored {
  readonly from: ArchivedItem;
  readonly app: AppSummary;
}

export function useArchive(api: ArchiveApi, editor: boolean, live: Lists): Archive {
  const listed = useLoad(
    useCallback(async () => (editor ? api.listArchivedApps() : []), [api, editor]),
  );
  const [actions] = useState(pendingActions);
  const restoring = actions.use();
  const [back, setBack] = useState<readonly Restored[]>([]);
  const archived = listed.state === "loaded" ? listed.value : undefined;
  const liveIds = new Set(live.apps.map(({ id }) => id));
  const kept = back.filter(({ from }) => {
    const found = archived?.find(({ id }) => id === from.id);
    if (found === undefined) {
      return archived === undefined || !liveIds.has(from.id);
    }
    // A different archive event is authoritative, even if the live list has not caught up yet.
    const former = from.archived;
    const now = found.archived;
    return now?.at === former?.at && now?.by === former?.by;
  });
  if (kept.length !== back.length) {
    setBack(kept);
  }
  const restore = async (item: ArchivedItem): Promise<void> =>
    actions.run(item.id, async () => {
      const app = await api.restoreApp(item.id);
      setBack((now) => [...now.filter(({ from }) => from.id !== item.id), { from: item, app }]);
    });
  const gone = new Set(kept.map(({ from }) => from.id));
  const restored = kept.filter(({ app }) => !liveIds.has(app.id)).map(({ app }) => app);
  const shownArchive = archived?.filter(({ id }) => !gone.has(id));
  const hidden = new Set(shownArchive?.map(({ id }) => id));
  return {
    apps: joined(
      live.apps.filter(({ id }) => !hidden.has(id)),
      restored,
    ),
    hubs: live.hubs,
    archived: shownArchive === undefined ? listed : { state: "loaded", value: shownArchive },
    restore,
    restoring,
    restored: kept.at(-1)?.app,
  };
}
