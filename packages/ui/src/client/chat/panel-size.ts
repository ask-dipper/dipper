// Asks the chat panel to fill the page or to dock, from outside it (concept/chat.md): New app
// starts its conversation as a full page, and a page the agent opens docks the panel, so the page
// isn't left behind a full-page chat. G then J then E turns it from one to the other. Work that
// takes the page, a skill that builds something or an answer too wide for the docked panel, offers
// the panel a full page, which a person who docked the conversation by hand has turned down.
import { useEffectEvent, useLayoutEffect } from "react";

type PanelSize = "full" | "docked";

/**
 * A size, whichever size the panel doesn't have now, or an offer: a full page, unless the person
 * docked the conversation by hand.
 */
type PanelAsk = PanelSize | "toggle" | "offer";

type Listener = (ask: PanelAsk) => void;

const listeners = new Set<Listener>();

/** Whether a full page was asked for while no panel was on the page. The next one takes it. */
let waiting = false;

/**
 * Asks the panel to fill the page, also one about to open, or to dock if it is on the page. A
 * toggle with no panel on the page asks the next one for a full page.
 */
export function askPanel(ask: PanelSize | "toggle"): void {
  waiting = ask !== "docked" && listeners.size === 0;
  for (const listener of listeners) {
    listener(ask);
  }
}

/**
 * Offers the panel on the page a full page. It stays docked when the person docked this
 * conversation by hand, and a closed panel opens later as it was.
 */
export function offerFullPage(): void {
  for (const listener of listeners) {
    listener("offer");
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
