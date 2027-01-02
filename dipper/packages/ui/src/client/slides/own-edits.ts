// The edits a person made since the page opened, for Undo to take back newest first.
import type { Slides } from "@dipper/core/browser";
import { useCallback, useRef, useState } from "react";
import { diffSlidesToOps } from "./deck-diff.ts";
import { undoIn } from "./deck-undo.ts";

/** One batch of edits, as it was saved. */
interface Done {
  readonly before: Slides;
  readonly after: Slides;
}

/** How many of their own batches a person can take back. */
const MOST_UNDOS = 100;

/** The newest batch the deck still holds something of, and the deck without it. */
function lastOf(done: readonly Done[], deck: Slides) {
  for (const [index, { before, after }] of [...done.entries()].toReversed()) {
    const without = undoIn(deck, before, after);
    if (diffSlidesToOps(deck, without).length > 0) {
      return { index, without };
    }
  }
  return undefined;
}

interface OwnEdits {
  /** Keeps a batch as it is saved, unless an undo made it. */
  readonly record: (before: Slides, after: Slides) => void;
  /** The deck without the newest batch it still holds something of, which then isn't kept. */
  readonly takeBack: (deck: Slides) => Slides;
  readonly canTakeBack: (deck: Slides) => boolean;
}

export function useOwnEdits(): OwnEdits {
  const [done, setDone] = useState<readonly Done[]>([]);
  const now = useRef(done);
  const undoing = useRef(false);
  const keep = useCallback((next: readonly Done[]) => {
    now.current = next;
    setDone(next);
  }, []);
  const record = useCallback(
    (before: Slides, after: Slides) => {
      // An undo is saved as an edit is, but isn't one to take back.
      if (!undoing.current) {
        keep([...now.current, { before, after }].slice(-MOST_UNDOS));
      }
      undoing.current = false;
    },
    [keep],
  );
  const takeBack = useCallback(
    (deck: Slides): Slides => {
      const last = lastOf(now.current, deck);
      if (last === undefined) {
        return deck;
      }
      keep(now.current.slice(0, last.index));
      undoing.current = true;
      return last.without;
    },
    [keep],
  );
  const canTakeBack = useCallback((deck: Slides) => lastOf(done, deck) !== undefined, [done]);
  return { record, takeBack, canTakeBack };
}
