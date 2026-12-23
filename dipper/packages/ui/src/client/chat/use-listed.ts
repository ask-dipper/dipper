// A list the chat reads again whenever something may have changed it, keeping what it shows until a
// new answer comes.
import { useCallback, useState } from "react";
import { useLoad, type Change } from "../data/load.ts";

interface Listed<T> {
  /** Undefined until it loads. A read that fails after that leaves the list as it was. */
  readonly list: readonly T[] | undefined;
  /** Why it hasn't loaded. */
  readonly problem: string | undefined;
  readonly refresh: () => void;
  /** Shows a change at once, and never lets a read from before it undo it. */
  readonly change: Change<readonly T[]>;
}

/** Reads the list now, on each refresh, and each time `changes` counts another change. */
export function useListed<T>(
  read: (() => Promise<readonly T[]>) | undefined,
  changes = 0,
): Listed<T> {
  const [asked, setAsked] = useState(0);
  const load = useLoad(read, { followWrites: false, again: asked + changes });
  // useLoad drops an answer once access is lost. The chat keeps its lists whatever the reason.
  const [shown, setShown] = useState<readonly T[]>();
  if (load.state === "loaded" && load.value !== shown) {
    setShown(load.value);
  }
  const refresh = useCallback(() => {
    setAsked((count) => count + 1);
  }, []);
  return {
    list: shown,
    problem: load.state === "failed" ? load.message : undefined,
    refresh,
    change: load.change,
  };
}
