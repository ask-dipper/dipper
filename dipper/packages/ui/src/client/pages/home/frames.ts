// Measure in Home's coordinate space. A smaller browser temporarily fits a saved frame to it.
import type { MotionProps } from "motion/react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { screenScale } from "../../data/on-screen.ts";
import { EASE, MOVE_MS, useReducedMotion } from "../../motion.ts";

export interface Area {
  readonly w: number;
  readonly h: number;
}
export interface Frame extends Area {
  readonly x: number;
  readonly y: number;
}
export const between = (low: number, value: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** The grid's largest size, before a big screen scales it up. */
export const PANE = { maxWidth: 1488, maxHeight: 792 };
/** Past this, Home's text looks oversized beside the top bar. */
const MOST_SCALE = 1.5;

/** How much a big screen enlarges the grid and everything on it to fill `room`. */
export const scaleOf = ({ w, h }: Area): number =>
  between(1, Math.min(w / PANE.maxWidth, h / PANE.maxHeight), MOST_SCALE);

export function roomy({ w: width, h: height }: Area): Frame {
  const w = Math.min(Math.round(width * 0.84), 1240);
  const h = Math.min(height - 56, 860);
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

export function fitted(box: Frame, area: Area): Frame {
  const w = between(440, box.w, area.w - 16);
  const h = between(280, box.h, area.h - 16);
  return { w, h, x: between(0, box.x, area.w - w), y: between(0, box.y, area.h - h) };
}

/** The width of the page an app is laid out for, such as a laptop's. */
const PAGE_PX = 1440;
/** Below this the smallest text is hard to read, so a narrow window reflows its app instead. */
const LEAST_ZOOM = 0.8;

/** How far a window `width` pixels wide zooms out, so its app wraps and cuts no more than on its page. */
export const zoomOf = (width: number): number => between(LEAST_ZOOM, width / PAGE_PX, 1);

export function pull(from: Frame, area: Area, edge: string, dx: number, dy: number): Frame {
  if (edge === "move") {
    return fitted({ ...from, x: from.x + dx, y: from.y + dy }, area);
  }
  const right = from.x + from.w;
  const bottom = from.y + from.h;
  const x = edge.includes("w") ? between(0, from.x + dx, Math.max(0, right - 440)) : from.x;
  const y = edge.includes("n") ? between(0, from.y + dy, Math.max(0, bottom - 280)) : from.y;
  return {
    x,
    y,
    w: edge.includes("e") ? between(440, from.w + dx, area.w - from.x) : right - x,
    h: edge.includes("s") ? between(280, from.h + dy, area.h - from.y) : bottom - y,
  };
}

export interface Stage {
  readonly area: Area;
  readonly from: Frame;
}

function faceOf(panel: HTMLElement, face: string | undefined): Frame {
  const stage = panel.getBoundingClientRect();
  const scale = screenScale(panel);
  const icon =
    face !== undefined
      ? panel.parentElement
          ?.querySelector(
            `[data-face="${CSS.escape(face)}"], [data-tile="${CSS.escape(face)}"] [data-face]`,
          )
          ?.getBoundingClientRect()
      : undefined;
  return icon
    ? {
        x: (icon.left - stage.left) / scale,
        y: (icon.top - stage.top) / scale,
        w: icon.width / scale,
        h: icon.height / scale,
      }
    : { x: stage.width / scale / 2 - 20, y: stage.height / scale - 40, w: 40, h: 40 };
}

export function useStage(
  face: string | undefined,
): [RefObject<HTMLDivElement | null>, Stage | undefined] {
  const panel = useRef<HTMLDivElement>(null);
  const [stage, set] = useState<Stage>();
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) {
      return undefined;
    }
    const measure = (): void => {
      const { clientWidth: w, clientHeight: h } = node;
      if (w > 16 && h > 56) {
        set({ area: { w, h }, from: faceOf(node, face) });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [face]);
  return [panel, stage];
}

export function useGrow(
  from: Frame,
  box: Frame,
): Pick<MotionProps, "style" | "initial" | "animate" | "exit" | "transition"> {
  const still = useReducedMotion();
  const small = { opacity: 0, scale: from.w / box.w };
  const origin = `${String(from.x + from.w / 2 - box.x)}px ${String(from.y + from.h / 2 - box.y)}px`;
  return {
    initial: still ? false : small,
    animate: { opacity: 1, scale: 1 },
    exit: still ? { opacity: 0 } : small,
    transition: {
      duration: still ? 0 : MOVE_MS / 1000,
      ease: EASE,
      opacity: { duration: still ? 0 : 0.12 },
    },
    style: { left: box.x, top: box.y, width: box.w, height: box.h, transformOrigin: origin },
  } as const;
}

export function usePanelFocus<T extends HTMLElement = HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}
