// Running a notebook's steps from its page. A run keeps its rows in core, so the page then reads
// every step again, as it does when the agent runs one from the chat.
import { createContext, use, useCallback, useMemo, useState } from "react";
import type { AppApi } from "../api.ts";
import { useWrites } from "../data/change-signal.ts";
import { errorMessage } from "../data/load.ts";

type RunNotebook = (app: string, step: string | undefined) => Promise<unknown>;

export interface Runs {
  /** The step asked for, or null for all of them. Undefined while nothing runs. */
  readonly running: string | null | undefined;
  /** Why the last run stopped, and at which step. */
  readonly problem: { readonly step: string | undefined; readonly text: string } | undefined;
  /** Runs one step, or all of them. */
  readonly run: (step?: string) => void;
}

const RunsContext = createContext<Runs | undefined>(undefined);
export const RunsProvider = RunsContext.Provider;
/** Undefined where the notebook is only shown. */
export const useRuns = (): Runs | undefined => use(RunsContext);

/** Core names the step that failed, which can be one that the step asked for reads. */
const FAILED = /^Step (\w+): (.*)$/su;

function problemOf(error: unknown): NonNullable<Runs["problem"]> {
  const message = errorMessage(error);
  const [, step, text = message] = FAILED.exec(message) ?? [];
  return { step, text };
}

/** The runs, and the page's API, which is another one after each so that the page reads again. */
export function useNotebookRuns(
  app: string,
  reads: AppApi,
  runNotebook: RunNotebook,
): { readonly api: AppApi; readonly runs: Runs } {
  const [state, setState] = useState<Omit<Runs, "run">>({ running: undefined, problem: undefined });
  const [ended, setEnded] = useState(0);
  const writes = useWrites();
  const run = useCallback(
    (step?: string) => {
      setState({ running: step ?? null, problem: undefined });
      void runNotebook(app, step)
        .then(
          () => undefined,
          (error: unknown) => problemOf(error),
        )
        .then((problem) => {
          setState({ running: undefined, problem });
          setEnded((count) => count + 1);
        });
    },
    [app, runNotebook],
  );
  const again = `${String(ended)}:${String(writes)}`;
  const api = useMemo(() => {
    const { datasetSource: _source, ...rest } = reads;
    // The page keeps what it read for as long as its API stays the same object (use-datasets.ts).
    return again === "" ? reads : rest;
  }, [reads, again]);
  return { api, runs: useMemo(() => ({ ...state, run }), [state, run]) };
}
