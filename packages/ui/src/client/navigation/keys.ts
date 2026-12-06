// The shortcuts that work on every page: ⌘K (Ctrl+K off a Mac) opens search, ⌘J (Ctrl+J) opens
// and closes the chat, ⌘⇧J (Ctrl+Shift+J) starts a new conversation in it, ? lists the shortcuts
// (concept/interface.md, "Search"), and G then a key goes somewhere (go-keys.ts).
import { useEffect } from "react";
import { GO_MS, goKeys, type GoTo, type Waiting } from "./go-keys.ts";
import { isTyping } from "./typing.ts";

/** Whether this is an Apple computer, where the shortcut key is ⌘ instead of Ctrl. */
function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(window.navigator.userAgent);
}

/** How the search shortcut is written on this computer. */
export function searchKeys(): string {
  return isMac() ? "⌘K" : "Ctrl K";
}

/** How the chat shortcut is written on this computer. */
export function chatKeys(): string {
  return isMac() ? "⌘J" : "Ctrl J";
}

/** How the new conversation shortcut is written on this computer. */
export function newChatKeys(): string {
  return isMac() ? "⌘⇧J" : "Ctrl Shift J";
}

/** How the undo shortcut on an app's draft is written on this computer. */
export function undoKeys(): string {
  return isMac() ? "⌘Z" : "Ctrl Z";
}

/** Whether the key press is ⌘ (Ctrl off a Mac) with this letter, and with Shift if `shift`. */
export function isShortcut(event: KeyboardEvent, letter: string, shift = false): boolean {
  const held = isMac() ? event.metaKey : event.ctrlKey;
  return held && !event.altKey && event.shiftKey === shift && event.key.toLowerCase() === letter;
}

function isHelp(event: KeyboardEvent): boolean {
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  return event.key === "?" && !modified && !isTyping(event.target);
}

interface GlobalKeys {
  readonly onSearch: () => void;
  readonly onHelp: () => void;
  /** Left out where there is no chat. */
  readonly onChat?: (() => void) | undefined;
  /** Starts a new conversation. Left out where there is no chat. */
  readonly onNewChat?: (() => void) | undefined;
  readonly onGo: (to: GoTo) => void;
  /** Hears what the keys wait for after each press, and nothing once the moment has passed. */
  readonly onWaiting?: ((waiting: Waiting | undefined) => void) | undefined;
}

/**
 * What the key press does, if it is a shortcut. Browsers use ⌘K and ⌘J for their own address bar
 * search and downloads, and Ctrl+Shift+J for their console, so the page takes them first.
 */
function shortcutOf(
  event: KeyboardEvent,
  keys: Omit<GlobalKeys, "onGo">,
): (() => void) | undefined {
  if (isShortcut(event, "k")) {
    return keys.onSearch;
  }
  if (isShortcut(event, "j")) {
    return keys.onChat;
  }
  if (isShortcut(event, "j", true)) {
    return keys.onNewChat;
  }
  return isHelp(event) ? keys.onHelp : undefined;
}

/** Listens for the shortcuts while the component is on the page. */
export function useGlobalKeys({
  onSearch,
  onHelp,
  onChat,
  onNewChat,
  onGo,
  onWaiting,
}: GlobalKeys): void {
  useEffect(() => {
    let goes = goKeys();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let armed = false;
    const wait = (waiting: Waiting | undefined): void => {
      clearTimeout(timer);
      armed = waiting !== undefined;
      onWaiting?.(waiting);
      if (waiting !== undefined) {
        timer = setTimeout(() => {
          wait(undefined);
        }, GO_MS);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      const { go, waiting } = goes(event);
      wait(waiting);
      if (go !== undefined) {
        event.preventDefault();
        onGo(go);
        return;
      }
      const run = shortcutOf(event, { onSearch, onHelp, onChat, onNewChat });
      if (run !== undefined) {
        event.preventDefault();
        run();
      }
    };
    const onFocus = (event: FocusEvent): void => {
      if (armed && isTyping(event.target)) {
        goes = goKeys();
        wait(undefined);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocus);
    return () => {
      if (armed) {
        wait(undefined);
      }
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusin", onFocus);
    };
  }, [onSearch, onHelp, onChat, onNewChat, onGo, onWaiting]);
}
