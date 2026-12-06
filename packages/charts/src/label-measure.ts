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

/** Rendered width in px of a label (12px text-xs by default) in the container's font. */
export function labelWidth(label: string, container: Element, font = "12px"): number {
  measureContext ??= document.createElement("canvas").getContext("2d");
  if (measureContext === null) {
    return label.length * 0.6 * Number.parseFloat(font.split(" ").at(-1) ?? "12");
  }
  measureContext.font = `${font} ${getComputedStyle(container).fontFamily}`;
  return measureContext.measureText(label).width;
}
