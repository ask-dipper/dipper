// The form that opens under a row: whether it is open, the button that has the focus again once it
// closes, and what the last save had to say.
import { useRef, useState, type RefObject } from "react";
import type { Opened } from "./opened.ts";

export interface RowForm {
  readonly open: boolean;
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly note: string | undefined;
  readonly setNote: (note: string | undefined) => void;
  readonly toggle: () => void;
  readonly close: () => void;
}

export function useRowForm(opened: Opened, id: string): RowForm {
  const button = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState<string>();
  const open = opened.id === id;
  const close = (): void => {
    opened.close();
    button.current?.focus();
  };
  const toggle = (): void => {
    setNote(undefined);
    if (open) {
      close();
    } else {
      opened.open(id);
    }
  };
  return { open, button, note, setNote, toggle, close };
}
