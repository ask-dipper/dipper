import { useEffect, useState, type RefObject } from "react";

/** How far from the screen a card starts loading, so it has drawn by the time it is reached. */
const AHEAD = "600px";

/**
 * True once the box has come near the screen, and from then on. Each custom component has a frame
 * of its own, so a long app opens only those a person gets to. `always` is for an export, which
 * draws the whole app.
 */
export function useNear(box: RefObject<HTMLElement | null>, always: boolean): boolean {
  const [near, setNear] = useState(always || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = box.current;
    if (near || element === null) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          setNear(true);
        }
      },
      { rootMargin: AHEAD },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [box, near]);
  return near;
}
