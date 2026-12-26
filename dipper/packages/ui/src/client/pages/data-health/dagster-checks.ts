// The changes to client.yaml that Dagster is still checking. It reads every source again for each,
// which takes up to half a minute on a client's stack, so a dialog closes and the page says what is
// being checked, or why it was refused. The server finishes a check even when the person leaves.
import { useCallback, useState } from "react";
import { errorMessage } from "../../data/load.ts";

/** What a change makes of one row or load, and why it was refused once it was. */
export interface Check<E> {
  readonly edit: E;
  readonly refused?: string;
}

export type Checks<E> = ReadonlyMap<string, Check<E>>;

export const isChecking = (check: Check<unknown> | undefined): boolean =>
  check !== undefined && check.refused === undefined;

/** Saves one change to the things it names by key. Says whether it was saved, and never rejects. */
export type RunCheck<E> = (
  edits: ReadonlyMap<string, E>,
  save: () => Promise<void>,
) => Promise<boolean>;

export function useChecks<E>(): { readonly checks: Checks<E>; readonly check: RunCheck<E> } {
  const [checks, setChecks] = useState<Checks<E>>(new Map());
  const check = useCallback<RunCheck<E>>(async (edits, save) => {
    const note = (why: { readonly refused?: string }) => {
      setChecks((now) => {
        const next = new Map(now);
        for (const [key, edit] of edits) {
          next.set(key, { edit, ...why });
        }
        return next;
      });
    };
    note({});
    try {
      await save();
    } catch (error) {
      note({ refused: errorMessage(error) });
      return false;
    }
    setChecks((now) => new Map([...now].filter(([key]) => !edits.has(key))));
    return true;
  }, []);
  return { checks, check };
}
