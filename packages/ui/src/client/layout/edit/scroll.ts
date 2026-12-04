// The page scrolls while a held component is near the window's top or bottom edge
// (concept/apps.md#layout), so a drag can reach a place that is off screen.
import { useEffect } from "react";

/** The page scrolls while the pointer is this close to the window's top or bottom edge. */
const EDGE_PX = 56;

/** How far to scroll in one frame with the pointer at `y`: faster the nearer the edge it is. */
export function scrollSpeed(y: number, height: number): number {
  if (y < EDGE_PX) {
    return -(EDGE_PX - y) / 3;
  }
  return y > height - EDGE_PX ? (y - height + EDGE_PX) / 3 : 0;
}

/**
 * While `on`, scrolls the window each frame the pointer is near its top or bottom edge, and calls
 * `scrolled` after, since the page moved under a pointer that stayed still.
 */
export function useEdgeScroll(
  on: boolean,
  pointerY: () => number | undefined,
  scrolled: () => void,
): void {
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    let frame = 0;
    const tick = (): void => {
      const y = pointerY();
      const speed = y === undefined ? 0 : scrollSpeed(y, window.innerHeight);
      if (speed !== 0) {
        window.scrollBy(0, speed);
        scrolled();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [on, pointerY, scrolled]);
}
