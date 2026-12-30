// The line the chat ends on while Dipper waits on a run the agent started, and the mark beside a
// conversation that waits (concept/chat.md#a-followed-run): each run by name with how it stands,
// read again every few seconds, and nothing once every run has ended.
import {
  historyGoing,
  isWork,
  loadTitle,
  pathOf,
  type HistoryLoad,
  type OneRun,
} from "@dipper/core/browser";
import { HourglassIcon } from "lucide-react";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Bird } from "../brand/bird.tsx";
import { formatCount } from "../data/format.ts";
import { inFlight } from "../data/run-status.ts";
import { Link } from "../navigation/router.tsx";
import type { ChatApi } from "./chat-api.ts";
import { about } from "./plan.tsx";
import { usePolled, useRuns, type ReadById } from "./use-runs.ts";
import type { FollowedRun } from "@dipper/agent/browser";

type History = Extract<FollowedRun, { kind: "history" }>;

/** A history load, with its load's name for people. */
type TitledHistory = HistoryLoad & { readonly title?: string | undefined };

/** The history loads by id, read with load.history now and again while any still goes. */
function useHistoryLoads(
  histories: readonly History[],
  loadHistory: ChatApi["loadHistory"],
): ReadById<TitledHistory> {
  const key = histories.map(({ id, load }) => `${id}:${load}`).join(" ");
  const read = useCallback(
    async (id: string): Promise<TitledHistory> => {
      const load = key
        .split(" ")
        .find((each) => each.startsWith(`${id}:`))
        ?.slice(id.length + 1);
      const history = load === undefined ? undefined : await loadHistory(load);
      const found = history?.historyLoads.find((each) => each.id === id);
      if (found === undefined) {
        throw new Error(`No history load ${id}.`);
      }
      return { ...found, title: history?.title };
    },
    [key, loadHistory],
  );
  return usePolled(
    histories.map(({ id }) => id),
    read,
    historyGoing,
  );
}

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Whole minutes since an instant, at least 1. */
const minutesSince = (instant: string): number =>
  Math.max(1, Math.floor((Date.now() - Date.parse(instant)) / 60_000));

/** How a run reads: waiting its turn, or running for so long against how long it usually takes. */
function runStatus(run: OneRun): string {
  if (run.status === "queued") {
    const starts = run.waiting?.startsInSeconds;
    return starts === undefined
      ? "Waiting its turn"
      : `Waiting its turn, starts in ${about(starts)}`;
  }
  if (run.startedAt === undefined) {
    return "Running";
  }
  const running = `Running for ${String(minutesSince(run.startedAt))} min`;
  return run.usualSeconds === undefined
    ? running
    : `${running}, usually ${about(run.usualSeconds)}`;
}

/** One run as the line shows it, or undefined once it has ended. */
interface Shown {
  readonly key: string;
  readonly name: string;
  readonly status?: string | undefined;
}

function shownRun(id: string, run: OneRun | undefined): Shown | undefined {
  if (run === undefined) {
    return { key: id, name: "A run" };
  }
  if (!inFlight(run.status)) {
    return undefined;
  }
  const name = capitalized(run.about ?? `run of ${run.title ?? loadTitle(run.job)}`);
  return { key: id, name, status: runStatus(run) };
}

function shownHistory(history: History, load: TitledHistory | undefined): Shown | undefined {
  if (load !== undefined && !historyGoing(load)) {
    return undefined;
  }
  return {
    key: history.id,
    name: `History load of ${load?.title ?? loadTitle(history.load)}`,
    status:
      load === undefined
        ? undefined
        : `${formatCount(load.loaded)} of ${formatCount(load.days)} days loaded`,
  };
}

/** Calls `onEnded` once for each set of runs, once every one of them has ended. */
function useOnEnded(ended: boolean, key: string, onEnded: () => void): void {
  const told = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (ended && told.current !== key) {
      told.current = key;
      onEnded();
    }
  }, [ended, key, onEnded]);
}

interface WaitingLineProps {
  readonly runs: readonly FollowedRun[];
  readonly api: Pick<ChatApi, "getRun" | "loadHistory">;
  /** Called once every run has ended, so the chat reads the conversation again. */
  readonly onEnded: () => void;
}

export function WaitingLine({ runs, api, onEnded }: WaitingLineProps): ReactNode {
  const ids = runs.flatMap((run) => (run.kind === "run" ? [run.id] : []));
  const histories = runs.flatMap((run) => (run.kind === "history" ? [run] : []));
  const read = useRuns(ids, api.getRun);
  const loads = useHistoryLoads(histories, api.loadHistory);
  const shown = runs.flatMap((run) => {
    const one =
      run.kind === "run" ? shownRun(run.id, read[run.id]) : shownHistory(run, loads[run.id]);
    return one === undefined ? [] : [one];
  });
  useOnEnded(shown.length === 0, runs.map(({ id }) => id).join(" "), onEnded);
  if (shown.length === 0) {
    return null;
  }
  return (
    <div className="flex min-w-0 items-start gap-2.5" role="status" aria-live="polite">
      <Bird size={32} title="Dipper is waiting on a run" blinks />
      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1 text-body">
        <ul className="flex flex-col gap-1">
          {shown.map(({ key, name, status }) => (
            <li key={key} className="flex min-w-0 items-start gap-2">
              <HourglassIcon aria-hidden className="h-lh w-3.5 shrink-0 text-fg-3" />
              <span className="min-w-0 flex-1 text-pretty wrap-anywhere">
                <span className="font-medium text-foreground">{name}</span>
                {status === undefined ? null : (
                  <>
                    <span aria-hidden className="text-fg-3">
                      {" · "}
                    </span>
                    <span className="text-fg-2">{status}</span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-caption wrap-anywhere text-fg-3">
          {shown.length === 1 ? "Dipper picks up when it ends." : "Dipper picks up when they end."}
          {shown.every(({ key }) => isWork(key)) ? null : (
            <>
              {" "}
              <Link href={pathOf({ page: "data-health" })} className="underline">
                See it in Data health
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

/** The mark beside a conversation Dipper waits on a run for, with words for a screen reader. */
export function WaitingMark(): ReactNode {
  return (
    <span className="flex shrink-0 items-center" title="Waiting on a run">
      <HourglassIcon aria-hidden className="size-3.5 text-fg-3" />
      <span className="sr-only">Waiting on a run</span>
    </span>
  );
}
