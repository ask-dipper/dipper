// Components glide to their new places (concept/apps.md#layout). After a drop, an undo, or a
// failed op that puts the layout back, each component that moved slides from where it was to
// where it is, with the Web Animations API. Only its position animates: its size snaps, and one
// that moved and changed size fades in instead. Places are kept by component id, since a moved
// component is drawn afresh. A component a gesture holds stays with the pointer, and glides from
// there once it is let go. Nothing glides for someone who asked for reduced motion.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { EASE_CSS, isReduced, MOVE_MS, QUICK_MS } from "../../motion.ts";
import { letGo } from "./follow.ts";
import { tilesIn } from "./tiles.ts";

/** A component's box on the page, in pixels from the layout's corner. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Each component's box, by its id. */
type Boxes = ReadonlyMap<string, Box>;

/** How a component gets to its new place: a slide from this far away, or a fade in. */
export type Glide = { readonly dx: number; readonly dy: number } | "enter";

// A slide is a move and a fade is quick, in the words of DESIGN.md's "Motion".
const SLIDE: KeyframeAnimationOptions = { duration: MOVE_MS, easing: EASE_CSS };
const ENTER: KeyframeAnimationOptions = { duration: QUICK_MS, easing: EASE_CSS };

/** Whether two lengths differ by a pixel or more: less is rounding, not a move. */
const differs = (a: number, b: number): boolean => Math.abs(a - b) >= 1;

/**
 * How each component that moved gets from its old box to its new one. A component that stayed
 * put, even at a new size, and one that wasn't drawn before, get nothing.
 */
export function deltas(before: Boxes, after: Boxes): Map<string, Glide> {
  const glides = new Map<string, Glide>();
  for (const [id, to] of after) {
    const from = before.get(id);
    if (from === undefined) {
      continue;
    }
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (!differs(dx, 0) && !differs(dy, 0)) {
      continue;
    }
    const resized = differs(from.width, to.width) || differs(from.height, to.height);
    glides.set(id, resized ? "enter" : { dx, dy });
  }
  return glides;
}

/** The layout as it was last seen: its width, and each component's box within it. */
interface Seen {
  readonly width: number;
  readonly boxes: Boxes;
}

/** Each component's box as it is on screen now, relative to the container. */
function look(container: HTMLElement): Seen {
  const origin = container.getBoundingClientRect();
  const boxes = new Map<string, Box>();
  for (const [id, tile] of tilesIn(container)) {
    const { left, top, width, height } = tile.getBoundingClientRect();
    boxes.set(id, { left: left - origin.left, top: top - origin.top, width, height });
  }
  return { width: origin.width, boxes };
}

/** False where the browser can't glide, as in tests, and for someone who asked for less motion. */
function canGlide(): boolean {
  return typeof ResizeObserver !== "undefined" && "animate" in Element.prototype && !isReduced();
}

type Running = Map<string, Animation>;

/** Ends the glides under way, so the components sit where the layout puts them. */
function stop(running: Running): void {
  for (const animation of running.values()) {
    animation.cancel();
  }
  running.clear();
}

/**
 * Where the components were, for the next glide to start from: their boxes as last seen, or for
 * one stopped mid-glide or just let go by a gesture, where it had got to.
 */
function origins(container: HTMLElement, seen: Seen, elsewhere: readonly string[]): Boxes {
  if (elsewhere.length === 0) {
    return seen.boxes;
  }
  const { boxes } = look(container);
  const from = new Map(seen.boxes);
  for (const id of elsewhere) {
    const box = boxes.get(id);
    if (box !== undefined) {
      from.set(id, box);
    }
  }
  return from;
}

function start(tile: HTMLElement, glide: Glide): Animation {
  if (glide === "enter") {
    return tile.animate([{ opacity: 0 }, { opacity: 1 }], ENTER);
  }
  const away = `translate(${String(glide.dx)}px, ${String(glide.dy)}px)`;
  return tile.animate([{ transform: away }, { transform: "none" }], SLIDE);
}

/** The ids of the components stopped mid-glide. */
const midGlide = (running: Running): string[] =>
  [...running].filter(([, animation]) => animation.playState === "running").map(([id]) => id);

/**
 * Looks at the layout again, and returns where its components were before, or undefined when
 * there is nothing to glide from. `released` is the component a gesture just let go, which is
 * still where the pointer left it: its tile goes back to its place here.
 */
function lookAgain(
  element: HTMLElement,
  state: { readonly seen: RefObject<Seen | undefined>; readonly running: Running },
  released: string | undefined,
): Boxes | undefined {
  const before = state.seen.current;
  const elsewhere = [...midGlide(state.running), ...(released === undefined ? [] : [released])];
  const from = before === undefined ? undefined : origins(element, before, elsewhere);
  const tile = released === undefined ? undefined : tilesIn(element).get(released);
  if (tile !== undefined) {
    letGo(tile);
  }
  if (!canGlide()) {
    // Nothing to start from once gliding is back on.
    state.seen.current = undefined;
    return undefined;
  }
  stop(state.running);
  const now = look(element);
  state.seen.current = now;
  return before === undefined || differs(before.width, now.width) ? undefined : from;
}

/**
 * Glides the components in `container` (each a `[data-tile]`) whenever `layout` changes where they
 * sit. A change in the container's width, as from the chat panel or the window, moves them with no
 * glide. The component a gesture holds (`held`) is left with the pointer.
 */
export function useGlide(
  container: RefObject<HTMLElement | null>,
  layout: readonly unknown[],
  held?: string,
): void {
  const seen = useRef<Seen>(undefined);
  const running = useRef<Running>(new Map());
  const holding = useRef<string>(undefined);
  useLayoutEffect(() => {
    const element = container.current;
    const released = holding.current === held ? undefined : holding.current;
    holding.current = held;
    const from =
      element === null
        ? undefined
        : lookAgain(element, { seen, running: running.current }, released);
    if (element === null || from === undefined || seen.current === undefined) {
      return;
    }
    const tiles = tilesIn(element);
    for (const [id, glide] of deltas(from, seen.current.boxes)) {
      const tile = tiles.get(id);
      if (tile !== undefined && id !== held) {
        running.current.set(id, start(tile, glide));
      }
    }
  }, [container, layout, held]);
  useEffect(() => {
    const element = container.current;
    if (element === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }
    // The container also changes height with its rows, which is the glide's own doing.
    const observer = new ResizeObserver(() => {
      if (seen.current !== undefined && differs(seen.current.width, element.offsetWidth)) {
        stop(running.current);
        seen.current = look(element);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [container]);
}
