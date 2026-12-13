// Only a workbook floats. Its top edge resizes the conversation above the composer.
import { useCallback, useLayoutEffect, useState, type RefObject } from "react";
import { readKept, writeKept } from "../browser/stored.ts";
import type { ResizeProps } from "./resize-handle.tsx";

const BOTTOM = 52;
const MARGIN = 10;
const HEIGHT_KEY = "dipper.chat-height";
const MIN_HEIGHT = 360;
const START_HEIGHT = 660;
const PREVIEW_HEIGHT = 740;

function storedHeight(): number | undefined {
  const px = Number(readKept(HEIGHT_KEY));
  return Number.isSafeInteger(px) && px >= MIN_HEIGHT ? px : undefined;
}

type Panel = RefObject<HTMLElement | null>;

/** CSS reserves space for the app header and sheet tabs. A moved panel can have less space above it. */
function available(node: HTMLElement): number {
  const css = Number.parseFloat(getComputedStyle(node).maxHeight);
  const limit = Number.isFinite(css) ? css : window.innerHeight;
  const bottom = node.getBoundingClientRect().bottom || window.innerHeight - BOTTOM;
  return Math.max(0, Math.floor(Math.min(limit, bottom - MARGIN)));
}

export function useHeight(
  panel: Panel,
  floating: boolean,
  preview: boolean,
): {
  readonly handle: ResizeProps;
  readonly measure: () => void;
} {
  const [chosen, setChosen] = useState(storedHeight);
  const [max, setMax] = useState(() => window.innerHeight);
  const size = Math.min(max, chosen ?? (preview ? PREVIEW_HEIGHT : START_HEIGHT));

  const measure = useCallback(() => {
    if (panel.current !== null) {
      setMax(available(panel.current));
    }
  }, [panel]);
  useLayoutEffect(() => {
    if (!floating || panel.current === null) {
      return;
    }
    // The header can change the CSS limit without a window resize.
    const observer = new ResizeObserver(measure);
    observer.observe(panel.current);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [floating, measure, panel]);

  const choose = (next: number | undefined): void => {
    setChosen(next);
    writeKept(HEIGHT_KEY, next === undefined ? "" : String(next));
  };
  return {
    handle: {
      panel,
      dimension: "height",
      min: Math.min(MIN_HEIGHT, max),
      max,
      size,
      choose,
      reset: () => {
        choose(undefined);
      },
    },
    measure,
  };
}
