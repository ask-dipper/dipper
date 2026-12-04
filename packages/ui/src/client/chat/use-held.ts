// What the ask box holds of one kind, such as images or CSV files: each prepared from a file the
// person added, held until the message is sent or they remove it, and why one wasn't taken.
import { useCallback, useRef, useState } from "react";

export interface Held<T> {
  readonly items: readonly T[];
  readonly preparing: boolean;
  readonly note: string | undefined;
  readonly setNote: (note: string | undefined) => void;
  /** How many more fit under the most a message holds, counting those being prepared. */
  readonly left: (most: number) => number;
  /** Prepares each file and holds what it makes, or says `failed` when one can't be made. */
  readonly prepare: (files: readonly File[], make: (file: File) => Promise<T>) => void;
  readonly remove: (index: number) => void;
  readonly clear: () => void;
}

export function useHeld<T>(failed: string): Held<T> {
  const [items, setItems] = useState<readonly T[]>(() => []);
  const [pending, setPending] = useState(0);
  const [note, setNote] = useState<string>();
  // How many are held or being prepared, so a second paste can't take the count past the most.
  const taken = useRef(0);
  // Which draft of the message they are for, so one prepared after a clear is dropped.
  const draft = useRef(0);
  const left = useCallback((most: number) => Math.max(most - taken.current, 0), []);
  const prepare = useCallback(
    (files: readonly File[], make: (file: File) => Promise<T>) => {
      taken.current += files.length;
      setPending((count) => count + files.length);
      const started = draft.current;
      const settle = (item: { readonly made: T } | undefined): void => {
        if (draft.current !== started) {
          return;
        }
        setPending((count) => count - 1);
        if (item === undefined) {
          // The file's own name and bytes stay out of the note: it only says it wasn't added.
          taken.current -= 1;
          setNote(failed);
        } else {
          setItems((held) => [...held, item.made]);
        }
      };
      for (const file of files) {
        make(file).then(
          (made) => {
            settle({ made });
          },
          () => {
            settle(undefined);
          },
        );
      }
    },
    [failed],
  );
  const remove = useCallback((index: number) => {
    taken.current -= 1;
    setNote(undefined);
    setItems((held) => held.filter((_item, at) => at !== index));
  }, []);
  const clear = useCallback(() => {
    draft.current += 1;
    taken.current = 0;
    setPending(0);
    setNote(undefined);
    setItems([]);
  }, []);
  return { items, preparing: pending > 0, note, setNote, left, prepare, remove, clear };
}
