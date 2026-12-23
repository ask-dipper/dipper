// Loads what search looks through, when the box opens: the apps, the hubs, and the metrics the
// person can see, and with the chat the skills they can run, with one command each. Each app
// comes with its component titles, so search never opens an app: app.get counts as the person
// opening it (concept/measurement.md#usage-events). They load again each time the box opens, so a
// new app shows without reloading the page, while the box shows what it loaded last.
import type { AppSummary, HubSummary, Metric, SkillSummary } from "@dipper/core/browser";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { Api } from "../../api.ts";
import { LOADING, listOf, settle, type Load } from "../../data/load.ts";
import type { SearchData } from "./results.ts";

export type SearchApi = Pick<Api, "listApps" | "listHubs" | "listMetrics" | "listSkills">;

/** What loaded, and what to tell the person about the parts that didn't. */
export interface SearchLoad {
  readonly data: SearchData;
  /** False until each part the box lists has loaded or failed once. */
  readonly ready: boolean;
  readonly problems: readonly string[];
}

/** A part read again keeps what it loaded before when the new reading fails. */
function kept<T>(before: Load<T>, next: Load<T>): Load<T> {
  return next.state === "failed" && before.state === "loaded" ? before : next;
}

/**
 * Loads each time `open` turns true, and keeps what it loaded meanwhile, so call it from outside
 * the dialog's content, which goes when the box closes. Skills load only with the chat, which runs
 * them; without it, or when they fail to load, search lists none.
 */
export function useSearchData(api: SearchApi, open: boolean, chat: boolean): SearchLoad {
  const [apps, setApps] = useState<Load<AppSummary[]>>(LOADING);
  const [hubs, setHubs] = useState<Load<HubSummary[]>>(LOADING);
  const [metrics, setMetrics] = useState<Load<Metric[]>>(LOADING);
  const [skills, setSkills] = useState<Load<SkillSummary[]>>(LOADING);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let live = true;
    /** Keeps the answer, unless the box closed or opened again before it came. */
    const keep = <T>(promise: Promise<T>, set: Dispatch<SetStateAction<Load<T>>>): void => {
      void settle(promise).then((part) => {
        if (live) {
          set((before) => kept(before, part));
        }
      });
    };
    if (chat) {
      keep(api.listSkills(), setSkills);
    }
    keep(api.listApps(), setApps);
    keep(api.listHubs(), setHubs);
    keep(
      api.listMetrics().then(({ metrics: list }) => list),
      setMetrics,
    );
    return () => {
      live = false;
    };
  }, [api, open, chat]);

  return {
    data: {
      apps: listOf(apps),
      hubs: listOf(hubs),
      metrics: listOf(metrics),
      skills: chat ? listOf(skills) : [],
    },
    ready: [apps, hubs, metrics, ...(chat ? [skills] : [])].every(
      ({ state }) => state !== "loading",
    ),
    problems: [
      ...(apps.state === "failed" ? ["Apps didn't load."] : []),
      ...(hubs.state === "failed" ? ["Hubs didn't load."] : []),
      ...(metrics.state === "failed" ? ["Metrics didn't load."] : []),
    ],
  };
}
