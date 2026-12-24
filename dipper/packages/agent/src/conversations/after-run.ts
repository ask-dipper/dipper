// What happens in the background once the run a message started ends: its reply waits to be read.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { SessionFailed, type Conversation } from "@earendil-works/pi-durable";

/** Where a background failure goes, and whether the agent is closing. */
export interface Sink {
  readonly onError: (error: unknown) => void;
  readonly closed: () => boolean;
}

/**
 * Whether a failure is one closing the agent caused, which is dropped on purpose: closing the
 * Harness rejects every wait still going, and the reply it would mark is kept and read later
 * anyway. A Session that failed is a real failure, so it is reported even while closing.
 */
export function droppedOnClose(error: unknown, closed: boolean): boolean {
  return closed && !(error instanceof SessionFailed);
}

/**
 * Handles the reply once its run ends. Not awaited by the caller, since a message's
 * send resolves once it is stored, before the agent answers. Any failure but one closing caused
 * goes to the agent's error sink.
 */
export function onceIdle(
  conversation: Conversation,
  sink: Sink,
  handle: () => Promise<void>,
): void {
  conversation
    .waitForIdle(BACKGROUND_CONTEXT)
    .then(handle)
    .catch((error: unknown) => {
      if (!droppedOnClose(error, sink.closed())) {
        sink.onError(error);
      }
    });
}
