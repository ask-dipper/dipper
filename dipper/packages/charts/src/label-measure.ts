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

/** The size of a label on an axis, text-caption, in px. */
const LABEL_PX = 12.5;

let measureContext: CanvasRenderingContext2D | null | undefined;

/** Read the chart's font once per layout, including after a theme font loads. */
function labelContext(container: Element | null): CanvasRenderingContext2D | null {
  if (container === null) {
    return null;
  }
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (measureContext !== null) {
    measureContext.font = `${String(LABEL_PX)}px ${getComputedStyle(container).fontFamily}`;
  }
  return measureContext;
}

/** Rendered width in px of a label in the container's font. */
export function labelWidth(label: string, container: Element | null): number {
  return labelContext(container)?.measureText(label).width ?? label.length * 0.6 * LABEL_PX;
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
    widest = Math.max(widest, context?.measureText(label).width ?? label.length * 0.6 * LABEL_PX);
    if (widest >= limit) {
      break;
    }
  }
  return widest;
}
