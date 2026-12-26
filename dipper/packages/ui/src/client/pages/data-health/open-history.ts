// What the Loads card reads of a load's history (concept/data-stack.md#history). The History
// dialog reads load.history when it opens, and again on the page's tick while a history load runs.
// The card reads it here, so the load's History button shows the same reading while its dialog is
// open (history-button.tsx). An earlier start date shows at once, while Dagster reads every source
// again to check it, which takes up to half a minute on a client's stack.
import { historyGoing, type LoadHistory, type OneLoad } from "@dipper/core/browser";
import { useCallback, useMemo, useState } from "react";
import { useLoadSaves, type Send } from "../../data/ahead.ts";
import { errorMessage, useLoad, type Load } from "../../data/load.ts";
import type { HealthCommands } from "../../stack-api.ts";
import { extendedDays } from "./history-days.ts";
import { inFlight } from "../../data/run-status.ts";

/** What anyone who sees loads reads of their history. */
export interface HistoryReads {
  readonly read: (load: string, signal: AbortSignal) => Promise<LoadHistory>;
  /** The page's count of ticks, which reads a running history load again. */
  readonly ticks: number;
  /** The loads with a run of a history load queued or running, as the page's runs show. */
  readonly loading: ReadonlySet<string>;
  /** The history the open dialog reads, which its load's button shows too. */
  readonly open?: OpenHistory | undefined;
}

/** The history of the load whose dialog is open. */
export interface OpenHistory {
  readonly load: string;
  readonly history: Load<LoadHistory>;
  /** Reads it again at once, as after a history load starts or is canceled. */
  readonly refresh: () => void;
  /** Whether Dagster is still checking an earlier start date, so nothing else can start. */
  readonly extending: boolean;
  /** Why the last earlier start date wasn't saved. */
  readonly refused: string | undefined;
  /** Moves the start date earlier. Unset for someone who may not. */
  readonly extend: ((from: string) => void) | undefined;
}

/** An earlier start date being saved, or why it wasn't. */
interface Extension {
  readonly title: string;
  readonly refused?: string;
}

const earlier =
  (load: string, from: string) =>
  (history: LoadHistory): LoadHistory =>
    history.load !== load || history.days === undefined
      ? history
      : { ...history, days: extendedDays(history.days, from) };

/**
 * The history of the load whose dialog is open, read when it opens, again on each tick while a
 * history load runs, and at once on refresh. Nothing while no dialog is open. A start date goes on
 * saving after its dialog closes, so `refused` gives the refusals of loads whose dialog isn't open.
 */
export function useOpenHistory(
  open: OneLoad | undefined,
  { read, ticks }: Pick<HistoryReads, "read" | "ticks">,
  save: HealthCommands["extendHistory"] | undefined,
): { readonly opened: OpenHistory | undefined; readonly refused: readonly string[] } {
  const load = open?.name;
  const [changed, setChanged] = useState(0);
  const readHistory = useMemo(
    () => (load === undefined ? undefined : async (signal: AbortSignal) => read(load, signal)),
    [read, load],
  );
  const held = useLoad(readHistory, {
    again: changed,
    poll: {
      ticks,
      busy: ({ historyLoads, trimRun }) =>
        historyGoing(historyLoads[0]) || inFlight(trimRun?.status),
    },
  });
  const { load: history, send } = useLoadSaves(held);
  const refresh = useCallback(() => {
    setChanged((count) => count + 1);
  }, []);
  const { extensions, extend } = useExtensions(send, save, refresh);
  const opened = useMemo(() => {
    if (open === undefined) {
      return undefined;
    }
    const extension = extensions.get(open.name);
    return {
      load: open.name,
      history,
      refresh,
      extending: extension !== undefined && extension.refused === undefined,
      refused: extension?.refused,
      extend:
        extend === undefined
          ? undefined
          : (from: string) => {
              extend(open, from);
            },
    };
  }, [open, history, refresh, extensions, extend]);
  const refused = [...extensions].flatMap(([name, { title, refused: why }]) =>
    name === load || why === undefined ? [] : [`${title}: ${why}`],
  );
  return { opened, refused };
}

/** The start dates being saved, or refused, by load. */
function useExtensions(
  send: Send<LoadHistory>,
  save: HealthCommands["extendHistory"] | undefined,
  refresh: () => void,
) {
  const [extensions, setExtensions] = useState<ReadonlyMap<string, Extension>>(new Map());
  const extend = useMemo(() => {
    if (save === undefined) {
      return undefined;
    }
    const note = (name: string, extension: Extension) => {
      setExtensions((now) => new Map([...now, [name, extension]]));
    };
    const finish = async ({ name, title }: OneLoad, from: string) => {
      note(name, { title });
      try {
        await send(earlier(name, from), async () => save(name, from));
        setExtensions((now) => new Map([...now].filter(([each]) => each !== name)));
      } catch (error) {
        note(name, { title, refused: errorMessage(error) });
      }
      refresh();
    };
    return (load: OneLoad, from: string) => {
      void finish(load, from);
    };
  }, [send, save, refresh]);
  return { extensions, extend };
}
