// What was typed in a hand-edit box (concept/apps.md#hand-edits), until the page shows it kept or
// the old text again. Leaving the box keeps it, and Escape puts the old text back.
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

type Box = HTMLInputElement | HTMLTextAreaElement;

/** What a hand-edit box spreads on its input or textarea. */
interface KeptBox {
  readonly value: string;
  readonly onChange: (event: ChangeEvent<Box>) => void;
  readonly onBlur: () => void;
  readonly onKeyDown: (event: KeyboardEvent<Box>) => void;
}

interface KeptBoxOptions {
  /** The component's own text, which the box shows until something is typed. */
  readonly text: string;
  /**
   * Keeps what was typed, or returns undefined when there is nothing to keep. The box shows the
   * typed text until the change settles.
   */
  readonly keep: (typed: string) => Promise<void> | undefined;
  /** Whether Enter starts a new line, so only Cmd/Ctrl+Enter keeps the text. */
  readonly multiline?: boolean;
}

export function useKeptBox({ text, keep, multiline = false }: KeptBoxOptions): KeptBox {
  const [typed, setTyped] = useState<string>();
  // Escape can close the menu too, and a box that leaves the page may still say it was left,
  // with what was typed before Escape.
  const putBack = useRef(false);
  const clear = (): void => {
    setTyped(undefined);
  };
  return {
    value: typed ?? text,
    onChange: (event) => {
      putBack.current = false;
      setTyped(event.target.value);
    },
    onBlur: () => {
      const kept = typed === undefined || putBack.current ? undefined : keep(typed);
      putBack.current = false;
      if (kept === undefined) {
        clear();
        return;
      }
      // A change that fails has told the page why (drafts/use-draft.ts), and the old text returns.
      // Anything typed since stays.
      const settle = (): void => {
        setTyped((now) => (now === typed ? undefined : now));
      };
      void kept.then(settle, settle);
    },
    onKeyDown: (event) => {
      if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
        event.currentTarget.blur();
      } else if (event.key === "Escape") {
        putBack.current = true;
        clear();
      }
    },
  };
}
