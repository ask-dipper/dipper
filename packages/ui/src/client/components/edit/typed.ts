// What was typed in a hand-edit box (concept/apps.md#hand-edits), until the page shows it kept or
// the old text again. Leaving the box keeps it, and Escape puts the old text back.
import { useRef, useState } from "react";

interface Typed {
  /** What was typed, or undefined while the box shows the component's own text. */
  readonly typed: string | undefined;
  readonly type: (text: string) => void;
  /** Puts the old text back, so leaving the box keeps nothing. */
  readonly putBack: () => void;
  /**
   * Keeps what was typed with `keep`, which returns undefined when there is nothing to keep. The
   * box shows the typed text until the change settles.
   */
  readonly leave: (keep: (typed: string) => Promise<void> | undefined) => void;
}

export function useTyped(): Typed {
  const [typed, setTyped] = useState<string>();
  // Escape can close the menu too, and a box that leaves the page may still say it was left,
  // with what was typed before Escape.
  const putBack = useRef(false);
  const clear = (): void => {
    setTyped(undefined);
  };
  return {
    typed,
    type: (text) => {
      putBack.current = false;
      setTyped(text);
    },
    putBack: () => {
      putBack.current = true;
      clear();
    },
    leave: (keep) => {
      const kept = typed === undefined || putBack.current ? undefined : keep(typed);
      putBack.current = false;
      if (kept === undefined) {
        clear();
        return;
      }
      // A change that fails has told the page why (drafts/use-draft.ts), and the old text returns.
      void kept.then(clear, clear);
    },
  };
}
