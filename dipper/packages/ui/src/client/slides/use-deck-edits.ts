// The deck as the person's hand edits leave it, before the draft holds them. A drag or typing makes
// many edits, so they are saved together once the person pauses.
import type { AppEditOp, Slides } from "@dipper/core/browser";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { diffSlidesToOps } from "./deck-diff.ts";

/** Saves edits to the draft, and settles once the page has the result or knows it was refused. */
export type SaveDeckEdits = (ops: readonly AppEditOp[]) => Promise<void>;

/** How long after the last edit they are saved. */
const PAUSE_MS = 350;

interface Unsaved {
  /** The deck the unsaved edits were made on. */
  readonly base: Slides;
  /** The deck as they leave it. */
  readonly deck: Slides;
  /** Runs their save. Unset while it runs. */
  readonly timer?: ReturnType<typeof setTimeout>;
}

/** Saves the last edits as the page closes. */
function useFlushOnClose(
  unsaved: RefObject<Unsaved | undefined>,
  flush: () => Promise<void>,
): void {
  // A layout effect, so a page that closes sends its last edits before its draft lets go.
  useLayoutEffect(
    () => () => {
      if (unsaved.current?.timer !== undefined) {
        void flush();
      }
    },
    [unsaved, flush],
  );
}

/**
 * Shows the saved deck, with the person's edits over it until their save settles. Then it shows
 * the saved one again, which holds the edits, or what was there before if they were refused.
 * Without `save`, as for a story, the edits stay on the page.
 */
export function useDeckEdits(
  saved: Slides,
  save: SaveDeckEdits | undefined,
): {
  readonly deck: Slides;
  readonly commit: (updater: (current: Slides) => Slides) => void;
  /** Saves ops the page can't draw ahead, such as a freeze, after the edits made before them. */
  readonly send: SaveDeckEdits;
} {
  const [ahead, setAhead] = useState<Slides>();
  const unsaved = useRef<Unsaved>(undefined);
  const lastSave = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef({ saved, save });
  useLayoutEffect(() => {
    latest.current = { saved, save };
  });

  const flush = useCallback(async (): Promise<void> => {
    const work = unsaved.current;
    const send = latest.current.save;
    if (work === undefined || send === undefined) {
      return;
    }
    clearTimeout(work.timer);
    const { base, deck } = work;
    // Edits made while this save runs are saved after it, on top of these.
    unsaved.current = { base: deck, deck };
    const ops = diffSlidesToOps(base, deck);
    if (ops.length > 0) {
      lastSave.current = send(ops);
    }
    // Edits that came to nothing wait too, since the page shows the deck the save before them left.
    await lastSave.current;
    if (unsaved.current.deck === deck) {
      unsaved.current = undefined;
      setAhead(undefined);
    }
  }, []);

  const commit = useCallback(
    (updater: (current: Slides) => Slides) => {
      const { saved: now } = latest.current;
      const work = unsaved.current ?? { base: now, deck: now };
      clearTimeout(work.timer);
      const deck = updater(work.deck);
      const timer = setTimeout(() => {
        void flush();
      }, PAUSE_MS);
      unsaved.current = { base: work.base, deck, timer };
      setAhead(deck);
    },
    [flush],
  );

  useFlushOnClose(unsaved, flush);
  const send = useCallback<SaveDeckEdits>(
    async (ops) => {
      const edits = unsaved.current?.timer === undefined ? undefined : flush();
      await Promise.all([edits, latest.current.save?.(ops)]);
    },
    [flush],
  );
  return { deck: ahead ?? saved, commit, send };
}
