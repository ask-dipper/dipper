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

/** Show a single row's change while it saves, or the reason it was refused. */
export function useChecks<E>(): {
  readonly checks: Checks<E>;
  readonly check: (key: string, edit: E, save: () => Promise<void>) => Promise<boolean>;
} {
  const [checks, setChecks] = useState<Checks<E>>(new Map());
  const check = useCallback(async (key: string, edit: E, save: () => Promise<void>) => {
    setChecks((now) => new Map(now).set(key, { edit }));
    try {
      await save();
    } catch (error) {
      setChecks((now) => new Map(now).set(key, { edit, refused: errorMessage(error) }));
      return false;
    }
    setChecks((now) => {
      const next = new Map(now);
      next.delete(key);
      return next;
    });
    return true;
  }, []);
  return { checks, check };
}
