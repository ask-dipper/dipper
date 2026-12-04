// Gives the keyboard's focus back to where it was when a dialog closes. Radix returns focus to a
// dialog's own trigger button, but search and the shortcuts list also open from a key press, with
// no trigger.
import { useCallback, useRef } from "react";

interface ReturnFocus {
  /** Call just before a dialog opens. */
  readonly remember: () => void;
  /** Call when the dialog has closed. */
  readonly giveBack: (event: Event) => void;
}

export function useReturnFocus(): ReturnFocus {
  const from = useRef<HTMLElement>(null);
  const remember = useCallback(() => {
    const { activeElement } = document;
    // From inside one dialog to the next, focus still returns to where the first one opened.
    if (activeElement instanceof HTMLElement && activeElement.closest("[role=dialog]") === null) {
      from.current = activeElement;
    }
  }, []);
  const giveBack = useCallback((event: Event) => {
    const target = from.current;
    if (target?.isConnected !== true) {
      return;
    }
    event.preventDefault();
    if (!document.activeElement?.closest("[role=dialog]")) {
      target.focus({ preventScroll: true });
    }
  }, []);
  return { remember, giveBack };
}
