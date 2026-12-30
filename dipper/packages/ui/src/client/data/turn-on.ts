// Turning on the sources that share a key and loading each for the first time, one after another
// (concept/connectors.md#the-standard-library). Each source is turned on by itself, so one that
// fails leaves the others on, and its problem shows beside its name.
import { historyGoing, loadTitle, type AddedSource, type SourceList } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import type { Api } from "../api.ts";
import { formatCount } from "./format.ts";
import { errorMessage } from "./load.ts";
import { useEvery } from "./refresh.ts";
import { inFlight } from "./run-status.ts";

export type TurnOnApi = Pick<
  Api,
  | "getRun"
  | "listSources"
  | "loadHistory"
  | "loadSource"
  | "loadSourceDays"
  | "switchSchedule"
  | "turnOnSource"
>;

export type SourceEntry = SourceList["sources"][number];

const HISTORY = "history_start";

/** Whether the source starts from a first day. */
export const takesHistory = ({ needs }: Pick<SourceEntry, "needs">): boolean =>
  needs.includes(HISTORY);

/** Whether a first day is all it needs. Anything else, such as which tables, is asked in chat. */
export const simple = ({ needs, connections, tableTakes }: SourceEntry): boolean =>
  connections === undefined && tableTakes === undefined && needs.every((name) => name === HISTORY);

/** How far one source has come. */
export type Progress =
  | { readonly state: "waiting" | "turningOn" | "loaded" | "on" }
  | { readonly state: "loading"; readonly words?: string; readonly watch: Watch }
  | {
      readonly state: "failed";
      readonly message: string;
      /** Whether the source is on, so only its load is left to try again. */
      readonly on: boolean;
    };

/** What to read to see whether a load has ended. */
interface Watch {
  readonly load: string;
  /** The run, for a load that isn't kept by day. */
  readonly run?: string;
}

interface TurnOnAsk {
  readonly sources: readonly SourceEntry[];
  readonly historyStart: string;
  /** Whether each source's schedule is switched on too. */
  readonly keep: boolean;
}

/** Starts the first load of a source just turned on. Without Dagster it loads later. */
async function firstLoad(api: TurnOnApi, { load }: AddedSource): Promise<Progress> {
  if (load === undefined) {
    return { state: "on" };
  }
  if (load.byDay === true) {
    const { historyLoad } = await api.loadSourceDays(load.name);
    return historyLoad === undefined
      ? { state: "loaded" }
      : { state: "loading", watch: { load: load.name } };
  }
  const { run } = await api.loadSource(load.name);
  return { state: "loading", watch: { load: load.name, run: run.id } };
}

/** Switches on the schedules that keep the load up to date, leaving its audits as they are. */
async function keepUpToDate(api: TurnOnApi, { load }: AddedSource): Promise<void> {
  for (const { name, role, on, switchable } of load?.schedules ?? []) {
    if (!on && switchable !== false && (role === undefined || role === "refresh")) {
      await api.switchSchedule(load?.name ?? "", name, true);
    }
  }
}

/** How a load that was running stands now. */
async function readAgain(api: TurnOnApi, watch: Watch): Promise<Progress> {
  if (watch.run !== undefined) {
    const { status, reason } = await api.getRun(watch.run);
    if (inFlight(status)) {
      return { state: "loading", watch };
    }
    return status === "succeeded"
      ? { state: "loaded" }
      : { state: "failed", on: true, message: reason ?? "The load didn’t finish." };
  }
  const [latest] = (await api.loadHistory(watch.load)).historyLoads;
  if (latest === undefined) {
    return { state: "loading", watch };
  }
  if (historyGoing(latest)) {
    const words = `${formatCount(latest.loaded)} of ${formatCount(latest.days)} days`;
    return { state: "loading", watch, words };
  }
  return latest.status === "succeeded"
    ? { state: "loaded" }
    : { state: "failed", on: true, message: "Some days didn’t load." };
}

const CHECK_MS = 5000;

type Put = (source: string, next: Progress) => void;

/** Turns one source on and starts its load. Answers with what went wrong, for a toast. */
async function turnOne(
  api: TurnOnApi,
  entry: SourceEntry,
  ask: TurnOnAsk,
  put: Put,
): Promise<string | undefined> {
  const { source } = entry;
  let added: AddedSource | undefined;
  try {
    put(source, { state: "turningOn" });
    added = await api.turnOnSource(source, takesHistory(entry) ? ask.historyStart : undefined);
    put(source, await firstLoad(api, added));
  } catch (error) {
    put(source, { state: "failed", on: added !== undefined, message: errorMessage(error) });
    return `${loadTitle(source)} didn’t start.`;
  }
  try {
    // The load has started by now, so a schedule that stays off takes nothing back.
    await (ask.keep ? keepUpToDate(api, added) : undefined);
    return undefined;
  } catch {
    return `${loadTitle(source)} is loading, but its daily schedule didn’t switch on.`;
  }
}

/** Reads the loads that are still going again, once each interval. */
function useWatching(api: TurnOnApi, progress: TurningOn["progress"], put: Put): void {
  const watched = Object.entries(progress).flatMap(([source, each]) =>
    each.state === "loading" ? [{ source, watch: each.watch }] : [],
  );
  const check = (): void => {
    for (const { source, watch } of watched) {
      readAgain(api, watch).then(
        (next) => {
          put(source, next);
        },
        // A read that fails is tried again the next time round.
        () => undefined,
      );
    }
  };
  useEvery(check, watched.length === 0 ? undefined : CHECK_MS);
}

export interface TurningOn {
  readonly progress: Readonly<Record<string, Progress>>;
  /** Whether sources are still being turned on. Loading goes on without the page. */
  readonly busy: boolean;
  /** Turns them on in order. Answers with what went wrong, a sentence for each. */
  readonly start: (ask: TurnOnAsk) => Promise<string[]>;
}

export function useTurnOn(api: TurnOnApi): TurningOn {
  const [progress, setProgress] = useState<TurningOn["progress"]>({});
  const [busy, setBusy] = useState(false);
  const put = useCallback<Put>((source, next) => {
    setProgress((now) => ({ ...now, [source]: next }));
  }, []);
  useWatching(api, progress, put);
  const start = async (ask: TurnOnAsk): Promise<string[]> => {
    setBusy(true);
    for (const { source } of ask.sources) {
      put(source, { state: "waiting" });
    }
    const problems: string[] = [];
    // Each one changes client.yaml and has Dagster load it again, so they go one at a time.
    for (const entry of ask.sources) {
      const problem = await turnOne(api, entry, ask, put);
      problems.push(...(problem === undefined ? [] : [problem]));
    }
    setBusy(false);
    return problems;
  };
  return { progress, busy, start };
}
