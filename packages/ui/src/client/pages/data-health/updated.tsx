// "Updated 20 sec ago" beside the Data health heading: how long since the loads were last read,
// which the page does again on its own (concept/interface.md#data-health-page). Its clock runs only
// once they have been read and while the tab shows, and catches up on coming back.
import type { ReactNode } from "react";
import { useRefreshedAt } from "../../data/refresh.ts";

const SECOND = 1000;
/** How often the words are worked out again. They step by this much, so they never jitter. */
const STEP = 5;

/** How long ago, in words coarse enough to stay still between steps. */
export function agoInWords(seconds: number): string {
  if (seconds < 2 * STEP) {
    return "Updated just now";
  }
  if (seconds < 60) {
    return `Updated ${String(Math.floor(seconds / STEP) * STEP)} sec ago`;
  }
  return `Updated ${String(Math.floor(seconds / 60))} min ago`;
}

/** Nothing until the loads have been read once. */
export function Updated({ at }: { readonly at: number | undefined }): ReactNode {
  const now = useRefreshedAt(at === undefined ? undefined : STEP * SECOND);
  if (at === undefined) {
    return null;
  }
  return (
    <p className="text-[12.5px] whitespace-nowrap text-fg-3 tabular-nums">
      {agoInWords(Math.max(0, Math.round((now - at) / SECOND)))}
    </p>
  );
}
