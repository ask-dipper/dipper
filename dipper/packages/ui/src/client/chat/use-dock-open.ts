// Open state for the chat dock, keeping the toggle callback stable for multi-key shortcuts.
import { useCallback, useLayoutEffect, useRef, useState } from "react";

export function useDockChatState(): {
  open: boolean;
  opened: boolean;
  setOpen: (on: boolean) => void;
  toggle: () => void;
  close: () => void;
} {
  const [open, show] = useState<boolean>();
  const visible = open === true;
  const shown = useRef(visible);
  useLayoutEffect(() => {
    shown.current = visible;
  }, [visible]);
  const setOpen = useCallback((on: boolean) => {
    show((previous) => (previous === undefined && !on ? undefined : on));
  }, []);
  const toggle = useCallback(() => {
    setOpen(!shown.current);
  }, [setOpen]);
  const close = useCallback(() => {
    setOpen(false);
  }, [setOpen]);
  return { open: visible, opened: open !== undefined, setOpen, toggle, close };
}
