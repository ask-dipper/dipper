// Drags and resizes on the layout (concept/apps.md#layout), for the layout to draw: the gesture
// that shows on the page, and the press that may start one (pointer.ts).
import type { Component } from "@dipper/core/browser";
import {
  useEffect,
  useLayoutEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { SendOp } from "../../data/app-edit.ts";
import type { Gesture } from "./gestures.ts";
import { Pointer } from "./pointer.ts";
import { useEdgeScroll } from "./scroll.ts";

export interface Gestures {
  /** The gesture that shows on the page: a component picked up, or one being resized. */
  readonly gesture: Gesture | undefined;
  /** For the layout's own element: a press inside it may start a gesture. */
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * Drags and resizes of `components` in `grid`, ending in `edit`'s ops. Without `edit`, and while
 * the components stack in one column, a press starts nothing.
 */
export function useGestures(
  grid: RefObject<HTMLElement | null>,
  components: readonly Component[],
  edit: SendOp | undefined,
): Gestures {
  const [shown, setShown] = useState<Gesture>();
  const [pointer] = useState(() => new Pointer(setShown));
  useLayoutEffect(() => {
    pointer.drew({ grid: grid.current, components, edit });
    // Once the layout has drawn the held tile at its new target, put it back under the pointer.
    pointer.settle();
  });
  // Editing turned off, or the page left, with a gesture under way: nothing is sent.
  const editing = edit !== undefined;
  useEffect(() => {
    if (!editing) {
      pointer.cancel();
    }
    return pointer.cancel;
  }, [editing, pointer]);
  useEdgeScroll(shown?.kind === "move", pointer.y, pointer.again);
  return { gesture: shown, onPointerDown: pointer.press };
}
