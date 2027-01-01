// Running and editing a notebook's steps from its page. A run keeps its rows in core, so the page
// then reads every step again, as it does when the agent runs one from the chat.
import type { PlainOp } from "@dipper/core/browser";
import { createContext, use, useCallback, useMemo, useRef, useState } from "react";
import type { AppApi } from "../api.ts";
import { useWrites } from "../data/change-signal.ts";
import { errorMessage } from "../data/load.ts";
import type { DraftOnPage } from "../drafts/use-draft.ts";

type RunAnalysis = (app: string, step?: string, draft?: boolean) => Promise<unknown>;

/** Sends a hand edit, whose ops are kept or refused as one. Returns whether they were kept. */
export type AnalysisEdit = (ops: PlainOp | readonly PlainOp[]) => Promise<boolean>;

export interface Runs {
  /** The step asked for, or null for all of them. Undefined while nothing runs. */
  readonly running: string | null | undefined;
  /** Why the last run stopped, and at which step. */
  readonly problem: { readonly step: string | undefined; readonly text: string } | undefined;
  /** Runs one step, or all of them, once the edits being kept are. */
  readonly run: (step?: string) => void;
  readonly edit: AnalysisEdit;
  /** Why the last edit was refused. */
  readonly refused: string | undefined;
}

const RunsContext = createContext<Runs | undefined>(undefined);
export const RunsProvider = RunsContext.Provider;
/** Undefined while the notebook is only being read. */
export const useRuns = (): Runs | undefined => use(RunsContext);

/** Core names the step that failed, which can be one that the step asked for reads. */
const FAILED = /^Step (\w+): (.*)$/su;

function problemOf(error: unknown): NonNullable<Runs["problem"]> {
  const message = errorMessage(error);
  const [, step, text = message] = FAILED.exec(message) ?? [];
  return { step, text };
}

/** Sends edits, and says when the one on its way is kept, so that a run can wait for it. */
function useEdits(send: DraftOnPage["actions"]["edit"]) {
  const pending = useRef<Promise<boolean>>(undefined);
  const edit = useCallback<AnalysisEdit>(
    async (ops) => {
      const kept = { current: false };
      const sent = send(ops, () => {
        kept.current = true;
      }).then(() => kept.current);
      pending.current = sent;
      const answer = await sent;
      if (pending.current === sent) {
        pending.current = undefined;
      }
      return answer;
    },
    [send],
  );
  const settled = useCallback(async () => (await pending.current) ?? true, []);
  return { edit, settled };
}

interface AnalysisOnPage {
  readonly app: string;
  readonly draft: DraftOnPage;
  readonly reads: AppApi;
  readonly runAnalysis: RunAnalysis;
}

/** The runs, and the page's API, which is another one after each so that the page reads again. */
export function useAnalysisRuns({ app, draft, reads, runAnalysis }: AnalysisOnPage): {
  readonly api: AppApi;
  readonly runs: Runs;
} {
  const { view, actions } = draft;
  const [state, setState] = useState<Pick<Runs, "running" | "problem">>({
    running: undefined,
    problem: undefined,
  });
  const drafting = view !== undefined;
  const [ended, setEnded] = useState(0);
  const writes = useWrites();
  const { edit, settled } = useEdits(actions.edit);
  const run = useCallback(
    (step?: string) => {
      const start = async (): Promise<Runs["problem"]> => {
        try {
          // A refused edit has said why, and the code it left behind isn't what the person asked to run.
          if (await settled()) {
            await runAnalysis(app, step, drafting);
          }
          return undefined;
        } catch (error) {
          return problemOf(error);
        }
      };
      setState({ running: step ?? null, problem: undefined });
      void start().then((problem) => {
        setState({ running: undefined, problem });
        setEnded((count) => count + 1);
      });
    },
    [app, runAnalysis, settled, drafting],
  );
  const again = [ended, writes, view?.version].join(":");
  const api = useMemo(() => {
    const { datasetSource: _source, ...rest } = reads;
    // The page keeps what it read for as long as its API stays the same object (use-datasets.ts).
    return again === "" ? reads : rest;
  }, [reads, again]);
  const refused = actions.problem;
  const runs = useMemo(() => ({ ...state, run, edit, refused }), [state, run, edit, refused]);
  return { api, runs };
}
