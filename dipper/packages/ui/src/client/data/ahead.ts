// Shows a change before the server answers, everywhere a person changes something and the page
// already knows the result. The change is drawn over what the server last said until its save
// settles. By then the server's own answer holds it, or the save was refused and what was there
// before is drawn again. Actions whose result only the server knows, or that are hard to take
// back, such as a publish, wait for the answer instead (action.ts).
import { useCallback, useMemo, useRef, useState } from "react";
import type { HeldLoad, Load } from "./load.ts";

/**
 * What a change does to the value. It is applied again to whatever the server says next, which
 * may already hold the change, so applying it twice must leave the same as applying it once.
 */
export type Patch<T> = (value: T) => T;

interface Ahead<T> {
  /** What the server last said, with the changes being saved on top. */
  readonly shown: T;
  /** Draws a change until its save settles. Rejects as the save does, so the caller says why. */
  readonly draw: (patch: Patch<T>, saving: Promise<unknown>) => Promise<void>;
}

/** For changes that already save in turn, such as a draft's. Others use useSaves or useLoadSaves. */
export function useAhead<T>(saved: T): Ahead<T> {
  const [changes, setChanges] = useState<readonly { readonly patch: Patch<T> }[]>([]);
  const draw = useCallback<Ahead<T>["draw"]>(async (patch, saving) => {
    const change = { patch };
    setChanges((now) => [...now, change]);
    try {
      await saving;
    } finally {
      setChanges((now) => now.filter((each) => each !== change));
    }
  }, []);
  const shown = useMemo(
    () => changes.reduce((value, { patch }) => patch(value), saved),
    [changes, saved],
  );
  return { shown, draw };
}

/** Runs saves one at a time, in the order they were asked for. One that fails doesn't stop the next. */
function useInTurn(): (save: () => Promise<void>) => Promise<void> {
  const last = useRef(Promise.resolve());
  return useCallback(async (save) => {
    const saving = last.current.then(save);
    last.current = saving.catch(() => undefined);
    return saving;
  }, []);
}

/** Draws a change, saves it in its turn, and keeps it on the page once that works. */
export type Send<T> = (patch: Patch<T>, save: () => Promise<unknown>) => Promise<void>;

/** The value with its changes ahead. `keep` changes what the page holds as saved. */
export function useSaves<T>(
  saved: T,
  keep: (patch: Patch<T>) => void,
): { readonly shown: T; readonly send: Send<T> } {
  const { shown, draw } = useAhead(saved);
  const inTurn = useInTurn();
  const send = useCallback<Send<T>>(
    async (patch, save) =>
      draw(
        patch,
        inTurn(async () => {
          await save();
          keep(patch);
        }),
      ),
    [draw, inTurn, keep],
  );
  return { shown, send };
}

/** The same for something the page fetched, which then needs no new read. */
export function useLoadSaves<T>(held: HeldLoad<T>): {
  readonly load: Load<T>;
  readonly send: Send<T>;
} {
  const { shown, draw } = useAhead<Load<T>>(held);
  const inTurn = useInTurn();
  const { change } = held;
  const send = useCallback<Send<T>>(
    async (patch, save) =>
      draw(
        (load) => (load.state === "loaded" ? { ...load, value: patch(load.value) } : load),
        inTurn(async () => {
          await save();
          change(patch);
        }),
      ),
    [draw, inTurn, change],
  );
  return { load: shown, send };
}
