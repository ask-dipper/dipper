// The panel width follows the viewport without changing the width saved for the next visit.
import { useState, useSyncExternalStore, type RefObject } from "react";
import { readKept, writeKept } from "../browser/stored.ts";
import type { ResizeProps } from "./resize-handle.tsx";
import {
  clampWidth,
  docks,
  maxWidth,
  MIN_WIDTH,
  parseWidth,
  START_WIDTH,
  WIDTH_KEY,
} from "./width-math.ts";

/** The stored width, or the starting one when there is none or the browser blocks storage. */
const storedWidth = (): number => parseWidth(readKept(WIDTH_KEY));

/** Keeps the width for the next visit. False when the browser blocks storage. */
const storeWidth = (width: number): boolean => writeKept(WIDTH_KEY, String(width));

function onResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => {
    window.removeEventListener("resize", listener);
  };
}

const windowWidth = (): number => window.innerWidth;

/** Whether the window has room for the panel beside the page. Without it, the chat is a full page. */
export function useDocks(): boolean {
  return docks(useSyncExternalStore(onResize, windowWidth));
}

export function useWidth(panel: RefObject<HTMLElement | null>): {
  width: number;
  handle: ResizeProps;
} {
  const [chosen, setChosen] = useState(storedWidth);
  const viewport = useSyncExternalStore(onResize, windowWidth);
  const width = clampWidth(chosen, viewport);
  const choose = (next: number): void => {
    setChosen(next);
    storeWidth(next);
  };
  return {
    width,
    handle: {
      panel,
      dimension: "width",
      size: width,
      min: MIN_WIDTH,
      max: maxWidth(viewport),
      choose,
      reset: () => {
        choose(START_WIDTH);
      },
    },
  };
}
