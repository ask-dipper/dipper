// Asks the chat panel to dock or to change size, from outside it (concept/chat.md): a page the
// agent opens docks the panel, so the page isn't left behind a full-page chat, and G then J then E
// turns it from one size to the other.
import { useEffectEvent, useLayoutEffect } from "react";

/** To dock, or to take whichever size the panel doesn't have now. */
type PanelAsk = "docked" | "toggle";

type Listener = (ask: PanelAsk | "full") => void;

const listeners = new Set<Listener>();

/** Whether a full page was asked for while no panel was on the page. The next one takes it. */
let waiting = false;

/**
 * Asks the panel on the page to dock, or to change size. A toggle with no panel on the page asks
 * the next one to open as a full page.
 */
export function askPanel(ask: PanelAsk): void {
  waiting = ask === "toggle" && listeners.size === 0;
  for (const listener of listeners) {
    listener(ask);
  }
}

/** Hands the panel each size asked of it, starting with a full page asked for before it opened. */
export function usePanelAsks(take: Listener): void {
  const taken = useEffectEvent(take);
  // Before the first paint, so a panel asked to open as a full page never shows docked first.
  useLayoutEffect(() => {
    const listener: Listener = (ask) => {
      taken(ask);
    };
    if (waiting) {
      waiting = false;
      listener("full");
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}
