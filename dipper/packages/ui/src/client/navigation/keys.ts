// The shortcuts that work on every page: ⌘K (Ctrl+K off a Mac) opens search, ⌘J (Ctrl+J) opens
// and closes the chat, ⌘⇧J (Ctrl+Shift+J) starts a new conversation in it, ? lists the shortcuts
// (concept/interface.md, "Search").
import { useEffect } from "react";
import { isTyping } from "./typing.ts";

/** Whether this is an Apple computer, where the shortcut key is ⌘ instead of Ctrl. */
function isMac(): boolean {
  return /Mac|iPad/.test(window.navigator.userAgent);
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

/**
 * Whether Alt, Ctrl or ⌘ is held. The browser and the system have their own uses for a key with
 * one, such as Alt+Left to go back, so a key that acts alone leaves it to them.
 */
export function isModified(event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey">): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}

function isHelp(event: KeyboardEvent): boolean {
  return event.key === "?" && !isModified(event) && !isTyping(event.target);
}

interface GlobalKeys {
  readonly onSearch: () => void;
  readonly onHelp: () => void;
  /** Left out where there is no chat. */
  readonly onChat?: (() => void) | undefined;
  /** Starts a new conversation. Left out where there is no chat. */
  readonly onNewChat?: (() => void) | undefined;
}

/**
 * What the key press does, if it is a shortcut. Browsers use ⌘K and ⌘J for their own address bar
 * search and downloads, and Ctrl+Shift+J for their console, so the page takes them first.
 */
function shortcutOf(event: KeyboardEvent, keys: GlobalKeys): (() => void) | undefined {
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
export function useGlobalKeys({ onSearch, onHelp, onChat, onNewChat }: GlobalKeys): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const run = shortcutOf(event, { onSearch, onHelp, onChat, onNewChat });
      if (run !== undefined) {
        event.preventDefault();
        // Holding the keys down repeats the press, which would open and close it over and over.
        if (!event.repeat) {
          run();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onSearch, onHelp, onChat, onNewChat]);
}
