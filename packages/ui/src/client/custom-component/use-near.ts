import { useEffect, useState, type RefCallback } from "react";

/** How far from the screen a card starts loading, so it has drawn by the time it is reached. */
const AHEAD = "600px";

/**
 * The ref for a card's box, and whether the box has come near the screen, true from then on. Each
 * custom component has a frame of its own, so a long app opens only those a person gets to.
 * `always` is for an export, which draws the whole app.
 */
export function useNear(always: boolean): readonly [RefCallback<HTMLElement>, boolean] {
  const [near, setNear] = useState(always || typeof IntersectionObserver === "undefined");
  // In state, so a box the page puts in place of this one is watched in its turn.
  const [box, setBox] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (near || box === null) {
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
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [box, near]);
  return [setBox, near];
}
