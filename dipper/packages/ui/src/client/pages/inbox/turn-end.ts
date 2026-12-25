import { useEffect } from "react";
import { reportInboxChanged } from "../../data/change-signal.ts";

/** How long after its turn a routine's run surely has its outcome. It takes about a second. */
const SETTLES_MS = 2500;

/**
 * Has Inbox read again when a turn ends. The server settles a routine's run a moment after the turn,
 * so Inbox reads once more then, or the thread would say it waits for the answer it just got. That
 * second read comes even if the person has opened another thread by then.
 */
export function useTurnEnd(running: boolean, settles = SETTLES_MS): void {
  useEffect(() => {
    if (!running) {
      reportInboxChanged();
      setTimeout(reportInboxChanged, settles);
    }
  }, [running, settles]);
}
