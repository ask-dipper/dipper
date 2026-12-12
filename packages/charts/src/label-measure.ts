// Measures axis label text so axes can drop labels that would collide.
import { useEffect, useReducer } from "react";

function documentFonts(): FontFaceSet | undefined {
  const fonts: unknown = Reflect.get(document, "fonts");
  return typeof fonts === "object" && fonts !== null ? document.fonts : undefined;
}

/** Invalidate cached measurements when a lazy theme font replaces its fallback. */
export function useFontRevision(): number {
  const [revision, update] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    const fonts = documentFonts();
    if (fonts === undefined) {
      return;
    }
    let active = true;
    const loaded = (): void => {
      if (active) {
        update();
      }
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

/** Read the chart's font once per layout, including after a theme font loads. */
function labelContext(container: Element | null): CanvasRenderingContext2D | null {
  if (container === null) {
    return null;
  }
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (measureContext !== null) {
    measureContext.font = `12px ${getComputedStyle(container).fontFamily}`;
  }
  return measureContext;
}

/** Rendered width in px of a label (12px text-xs) in the container's font. */
export function labelWidth(label: string, container: Element): number {
  return labelContext(container)?.measureText(label).width ?? label.length * 0.6 * 12;
}

/** The widest label, stopping once extra width can no longer affect the axis. */
export function widestLabel(
  labels: readonly string[],
  container: Element | null,
  limit: number,
): number {
  const context = labelContext(container);
  let widest = 0;
  for (const label of labels) {
    widest = Math.max(widest, context?.measureText(label).width ?? label.length * 0.6 * 12);
    if (widest >= limit) {
      break;
    }
  }
  return widest;
}
