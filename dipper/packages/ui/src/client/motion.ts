// The motion vocabulary (DESIGN.md, "Motion"): how long each kind of motion takes, and the one
// easing they share, quick to start and soft to land. Stylesheets and classes take the same values
// from --theme-quick, move and ease in tokens.css. Each piece of motion says for itself what it
// does with reduced motion on.
import { useSyncExternalStore } from "react";

/** A change of color or opacity, in milliseconds. */
export const QUICK_MS = 150;

/** Something changing place or size, in milliseconds. */
export const MOVE_MS = 240;

/** Data arriving, once, in milliseconds. */
export const REVEAL_MS = 600;

/** The easing's control points, as Motion takes them. */
export const EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];

/** The easing as CSS and the Web Animations API take it. */
export const EASE_CSS = `cubic-bezier(${EASE.join(", ")})`;

const REDUCED = "(prefers-reduced-motion: reduce)";

function onReduced(listener: () => void): () => void {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", listener);
  return () => {
    query.removeEventListener("change", listener);
  };
}

/** Whether the person asked their system for reduced motion, read once, outside a component. */
export const isReduced = (): boolean => window.matchMedia(REDUCED).matches;

/** Whether the person asked their system for reduced motion. */
export function useReducedMotion(): boolean {
  // Static pages render the resting mark before a browser can tell us its preference.
  return useSyncExternalStore(onReduced, isReduced, () => true);
}
