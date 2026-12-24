// Whether the screen is touched, not pointed at: a screen with no hover shows in a popover on a
// tap what a pointer sees on hover, such as a metric's card or a cell's full value.
import { useSyncExternalStore } from "react";

const NO_HOVER = "(hover: none)";

function watchHover(changed: () => void): () => void {
  const query = window.matchMedia(NO_HOVER);
  query.addEventListener("change", changed);
  return () => {
    query.removeEventListener("change", changed);
  };
}

/** Whether the screen is touched, not pointed at, so nothing can hover. */
export function useTouch(): boolean {
  return useSyncExternalStore(
    watchHover,
    () => window.matchMedia(NO_HOVER).matches,
    () => false,
  );
}
