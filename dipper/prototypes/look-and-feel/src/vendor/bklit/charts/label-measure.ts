// Local addition (not upstream): measures axis label text so axes can drop labels that would collide.
import { useEffect, useReducer } from "react";

/** Invalidate cached measurements when a lazy theme font replaces its fallback. */
export function useFontRevision(): number {
  const [revision, update] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let active = true;
    const loaded = () => {
      if (active) update();
    };
    fonts.addEventListener("loadingdone", loaded);
    void fonts.ready.then(loaded);
    return () => {
      active = false;
      fonts.removeEventListener("loadingdone", loaded);
    };
  }, []);
  return revision;
}
let measureContext: CanvasRenderingContext2D | null | undefined;

/** Rendered width in px of a label (12px text-xs by default) in the container's font. */
export function labelWidth(label: string, container: Element, font = "12px"): number {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (!measureContext) {
    return label.length * 0.6 * Number.parseFloat(font.split(" ").at(-1) ?? "12");
  }
  measureContext.font = `${font} ${getComputedStyle(container).fontFamily}`;
  return measureContext.measureText(label).width;
}

// Local change: labels come from query results with no length limit. Longer text can never fit a chart
// label, and a binary search keeps the measurement count logarithmic instead of one per character.
const maxFitChars = 1000;

/** The label, shortened with an ellipsis to fit maxWidth, or null when fewer than minChars characters fit. */
export function fitLabel(label: string, maxWidth: number, container: Element, font = "12px", minChars = 1): string | null {
  if (label.length <= maxFitChars && labelWidth(label, container, font) <= maxWidth) {
    return label;
  }
  const shortened = (end: number) => `${label.slice(0, end).trimEnd()}…`;
  let best: string | null = null;
  let low = minChars;
  let high = Math.min(label.length - 1, maxFitChars);
  while (low <= high) {
    const end = Math.floor((low + high) / 2);
    const short = shortened(end);
    if (labelWidth(short, container, font) <= maxWidth) {
      best = short;
      low = end + 1;
    } else {
      high = end - 1;
    }
  }
  return best;
}
