// Keeps the filter bar on screen while the page scrolls (concept/interface.md#app-and-hub-pages):
// it sticks under the top bar, across the page's whole width, and draws a rule under itself once
// the page has scrolled under it, over a table's own sticky header. A view in a chat scrolls
// inside the chat, so it doesn't pin.
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** Pin only while at least half the space below the top bar remains for the app. */
function usePinning() {
  const [mark, setMark] = useState<HTMLElement | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);
  const [fits, setFits] = useState(false);
  useEffect(() => {
    if (mark === null || bar === null) {
      return undefined;
    }
    const top = Number.parseFloat(getComputedStyle(bar).top) || 0;
    const measure = () => {
      setFits(bar.offsetHeight * 2 <= window.innerHeight - top);
    };
    // Filters can wrap without a window resize, for instance when chat opens.
    const size = new ResizeObserver(measure);
    size.observe(bar);
    window.addEventListener("resize", measure);
    // The mark leaves the space under the top bar when the filters stick.
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(
            ([entry]) => {
              setStuck(entry !== undefined && !entry.isIntersecting);
            },
            { rootMargin: `-${String(top + 1)}px 0px 0px 0px` },
          );
    observer?.observe(mark);
    return () => {
      observer?.disconnect();
      size.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [mark, bar]);
  return { setMark, setBar, fits, stuck: fits && stuck };
}

interface PinnedBarProps {
  /** Whether to pin it. Off, the bar sits on the page as it is. */
  readonly on: boolean;
  readonly children: ReactNode;
}

export function PinnedBar({ on, children }: PinnedBarProps): ReactNode {
  const { setMark, setBar, fits, stuck } = usePinning();
  if (!on) {
    return children;
  }
  return (
    <>
      <div ref={setMark} aria-hidden="true" className="-mb-4 h-0" />
      <div
        ref={setBar}
        data-pinned-bar
        data-pinned={stuck ? "" : undefined}
        className={cn(
          fits && "sticky",
          "top-(--chrome) z-20 -mx-6 -my-3 bg-background px-6 py-3 empty:hidden",
          "border-b border-transparent transition-colors data-pinned:border-line-strong data-pinned:bg-card",
        )}
      >
        {children}
      </div>
    </>
  );
}
