// A change a person asks for with a button: whether it is running, and why the last one failed.
import { useCallback, useRef, useState } from "react";
import { errorMessage } from "./load.ts";
import { store } from "./store.ts";

export interface Action {
  readonly busy: boolean;
  /** Why the last run failed, in words to show. */
  readonly problem: string | undefined;
  /**
   * Runs the work. A failure shows as the problem and ends the run. A success leaves it busy,
   * since the work then closes or replaces what ran it, unless the action is one to run `again`.
   * Calls while busy do nothing, even before React updates.
   */
  readonly run: (work: () => Promise<unknown>) => void;
  /** Drops the problem, as when the person changes what failed. */
  readonly clear: () => void;
}

interface ActionOptions {
  readonly again?: boolean;
  readonly message?: (error: unknown) => string;
}

export function useAction({ again = false, message = errorMessage }: ActionOptions = {}): Action {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const run = useCallback(
    (work: () => Promise<unknown>): void => {
      if (locked.current) {
        return;
      }
      locked.current = true;
      setBusy(true);
      setProblem(undefined);
      const perform = async (): Promise<void> => {
        try {
          await work();
          if (!again) {
            return;
          }
        } catch (error) {
          setProblem(message(error));
        }
        locked.current = false;
        setBusy(false);
      };
      void perform();
    },
    [again, message],
  );
  const clear = useCallback(() => {
    setProblem(undefined);
  }, []);
  return { busy, problem, run, clear };
}

interface PendingActions {
  readonly use: () => ReadonlySet<string>;
  readonly run: (key: string, work: () => Promise<void>) => Promise<void>;
}

/** Keeps each action from repeating while pending, without blocking actions with other keys. */
export function pendingActions(): PendingActions {
  const pending = store<ReadonlySet<string>>(new Set());
  return {
    use: pending.use,
    run: async (key: string, work: () => Promise<void>): Promise<void> => {
      if (pending.get().has(key)) {
        return;
      }
      pending.set(new Set([...pending.get(), key]));
      try {
        await work();
      } finally {
        const next = new Set(pending.get());
        next.delete(key);
        pending.set(next);
      }
    },
  };
}
