// Keeps the filter bar on screen while the page scrolls (concept/interface.md#app-and-hub-pages):
// it sticks under the top bar, across the page's whole width, and draws a rule under itself once
// the page has scrolled under it, over a table's own sticky header. On a phone the bar would take
// a third of the screen, so it scrolls with the page there. A view in a chat scrolls inside the
// chat, so it doesn't pin.
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

type SetElement = (element: HTMLElement | null) => void;

/** Whether the bar has stuck, seen by a mark just above it leaving the space under the top bar. */
function useStuck(): [SetElement, SetElement, boolean] {
  const [mark, setMark] = useState<HTMLElement | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    // A browser without the observer, such as a test's, never draws the rule.
    if (mark === null || bar === null || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const top = Number.parseFloat(getComputedStyle(bar).top) || 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setStuck(entry !== undefined && !entry.isIntersecting);
      },
      { rootMargin: `-${String(top + 1)}px 0px 0px 0px` },
    );
    observer.observe(mark);
    return () => {
      observer.disconnect();
    };
  }, [mark, bar]);
  return [setMark, setBar, stuck];
}

interface PinnedBarProps {
  /** Whether to pin it. Off, the bar sits on the page as it is. */
  readonly on: boolean;
  readonly children: ReactNode;
}

export function PinnedBar({ on, children }: PinnedBarProps): ReactNode {
  const [setMark, setBar, stuck] = useStuck();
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
          "top-(--chrome) z-20 -mx-6 sm:sticky -my-3 bg-background px-6 py-3 empty:hidden",
          "border-b border-transparent transition-colors data-pinned:border-border",
        )}
      >
        {children}
      </div>
    </>
  );
}
