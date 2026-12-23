// A list the chat reads again whenever something may have changed it, keeping what it shows until a
// new answer comes.
import { useCallback, useState } from "react";
import { useLoad } from "../data/load.ts";

interface Listed<T> {
  /** Undefined until it loads. A failed read leaves the list as it was. */
  readonly list: readonly T[] | undefined;
  /** Why it hasn't loaded. */
  readonly problem: string | undefined;
  readonly refresh: () => void;
  /** Shows a change at once, and reads the list again in place of any read from before it. */
  readonly change: (next: (list: readonly T[]) => readonly T[]) => void;
}

/** Reads the list now, on each refresh, and each time `changes` counts another change. */
export function useListed<T>(
  read: (() => Promise<readonly T[]>) | undefined,
  changes = 0,
): Listed<T> {
  const [asked, setAsked] = useState(0);
  const load = useLoad(read, { followWrites: false, again: asked + changes, keepEqual: false });
  const [last, setLast] = useState<{ load: typeof load; list: readonly T[] | undefined }>({
    load,
    list: undefined,
  });
  if (last.load !== load) {
    setLast({ load, list: load.state === "loaded" ? load.value : last.list });
  }
  const refresh = useCallback(() => {
    setAsked((count) => count + 1);
  }, []);
  const change = useCallback<Listed<T>["change"]>(
    (next) => {
      setLast((before) => ({ ...before, list: before.list && next(before.list) }));
      refresh();
    },
    [refresh],
  );
  const problem = load.state === "failed" ? load.message : undefined;
  return { list: last.list, problem, refresh, change };
}
