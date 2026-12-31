// A list a command gives a page at a time. "Show more" adds to what is there, and reading again
// after a change reads as many pages as the person had opened.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, type Action } from "../../data/action.ts";
import { useLoad, type Load } from "../../data/load.ts";

interface Page<T> {
  readonly items: readonly T[];
  readonly next?: string;
  readonly unavailable: readonly string[];
}

type ReadPage<T> = (after?: string) => Promise<Page<T>>;

export interface Listing<T> {
  readonly load: Load<Page<T>>;
  /** The list is from before the person changed what to look for, and the new one is on its way. */
  readonly stale: boolean;
  readonly more: Pick<Action, "busy" | "problem"> & { readonly read: () => void };
}

const joined = <T>(first: Page<T>, then: Page<T>): Page<T> => ({
  ...then,
  items: [...first.items, ...then.items],
  unavailable: [...new Set([...first.unavailable, ...then.unavailable])],
});

async function readPages<T>(read: ReadPage<T>, count: number): Promise<Page<T>> {
  let found = await read();
  for (let page = 1; page < count && found.next !== undefined; page += 1) {
    // Each page starts where the one before it ended, so they can't be read together.
    found = joined(found, await read(found.next));
  }
  return found;
}

/** Keep `read` the same between draws, as with useLoad. */
export function useListing<T>(read: ReadPage<T>, again = 0): Listing<T> {
  const opened = useRef({ read, pages: 1 });
  const load = useLoad(
    useCallback(async () => {
      if (opened.current.read !== read) {
        opened.current = { read, pages: 1 };
      }
      return readPages(read, opened.current.pages);
    }, [read]),
    { again },
  );
  const [last, setLast] = useState<Load<Page<T>>>(load);
  if (load.state !== "loading" && load !== last) {
    setLast(load);
  }
  const { busy, problem, run, clear } = useAction({ again: true });
  useEffect(clear, [read, clear]);
  const next = load.state === "loaded" ? load.value.next : undefined;
  return {
    load: load.state === "loading" ? last : load,
    stale: load.state === "loading" && last.state !== "loading",
    more: {
      busy,
      problem,
      read: () => {
        run(async () => {
          if (next === undefined) {
            return;
          }
          const page = await read(next);
          // By now the person may be looking for something else, or this page may be there already.
          load.change((held) => {
            if (held.next !== next || opened.current.read !== read) {
              return held;
            }
            opened.current = { read, pages: opened.current.pages + 1 };
            return joined(held, page);
          });
        });
      },
    },
  };
}

/** What the person typed, once they stop for a moment, so each letter doesn't search again. */
export function useSettled(value: string, waitMs = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, waitMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, waitMs]);
  return settled;
}
