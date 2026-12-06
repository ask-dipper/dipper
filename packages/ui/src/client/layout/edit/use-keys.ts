// The keyboard's side of the layout (concept/apps.md#layout): arrow keys on a component's grip
// move it and on a resize handle size it, a double-click on the bottom handle fits its height to
// its content, and each says what it did for a screen reader. They end in the same ops as a drag.
import { blocksOf, landing, smallestSize, type Block, type Component } from "@dipper/core/browser";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import type { SendOp } from "../../data/app-edit.ts";
import { fittedHeight } from "./fit.ts";
import { samePlace, type Edges } from "./gestures.ts";
import { nudged, sized } from "./keys.ts";
import { sizeLabel } from "./outline.tsx";
import { edgesOf, placedIn, tileOf, type Placed } from "./tiles.ts";

export interface Keys {
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onDoubleClick: (event: MouseEvent<HTMLElement>) => void;
  /** What the last key press did, for the layout to say. */
  readonly said: string;
}

/** Which handle a key press is on: "move" for the grip, or the edges it resizes. */
type Part = "move" | Edges;

/** The component a handle belongs to, and which handle it is. */
interface Handle extends Placed {
  readonly part: Part;
}

function handleAt(target: EventTarget, components: readonly Component[]): Handle | undefined {
  const element =
    target instanceof Element ? target.closest("[data-resize], button[data-drag-handle]") : null;
  const placed = placedIn(element?.closest("[data-tile]"), components);
  if (element === null || placed === undefined) {
    return undefined;
  }
  return { ...placed, part: edgesOf(element) ?? "move" };
}

const nameOf = ({ title, id }: Component): string => title ?? id;

/** What a key press on a handle would leave, and what to say once it has. */
interface Outcome {
  /** What the op asks for. */
  readonly aim: Block;
  /** Where that leaves the component. */
  readonly to: Block;
  readonly said: string;
}

function moveOutcome(
  handle: Handle,
  blocks: readonly Block[],
  aim: Block | undefined,
): Outcome | undefined {
  if (aim === undefined) {
    return undefined;
  }
  const to = landing(blocks, aim);
  const where = `column ${String(to.x + 1)}, row ${String(to.y + 1)}`;
  return { aim, to, said: `Moved ${nameOf(handle.component)} to ${where}.` };
}

function sizeOutcome(
  { component, block }: Placed,
  edges: Edges,
  { key, big }: { readonly key: string; readonly big: boolean },
): Outcome | undefined {
  const min = smallestSize(component.type);
  const to = sized(block, { edges, key, big }, min);
  if (to === undefined) {
    return undefined;
  }
  const smallest = to.w === min.w && to.h === min.h ? " (smallest)" : "";
  return { aim: to, to, said: `${nameOf(component)}: ${sizeLabel(to)}${smallest}.` };
}

/** What an arrow key on a handle would leave: a move for the grip, a size for an edge. */
function outcomeOf(
  handle: Handle,
  components: readonly Component[],
  { key, shiftKey }: Pick<KeyboardEvent, "key" | "shiftKey">,
): Outcome | undefined {
  if (handle.part !== "move") {
    return sizeOutcome(handle, handle.part, { key, big: shiftKey });
  }
  const blocks = blocksOf([...components]);
  return moveOutcome(handle, blocks, nudged(blocks, handle.block, key, shiftKey));
}

/** Sends the op that takes a block from where it is to `to`. */
function send(edit: SendOp, from: Block, to: Block): void {
  const { id } = from;
  if (to.w !== from.w || to.h !== from.h) {
    void edit({ op: "layout.resize", id, w: to.w, h: to.h });
  } else {
    void edit({ op: "layout.move", id, x: to.x, y: to.y });
  }
}

/** The handle to focus again once the layout has moved its component's element. */
interface Focus {
  readonly id: string;
  readonly part: Part;
  readonly before: Element | null;
}

function focusAgain(grid: HTMLElement | null, { id, part }: Focus): void {
  const tile = grid === null ? undefined : tileOf(grid, id);
  const selector = part === "move" ? "button[data-drag-handle]" : `[data-resize="${part}"]`;
  const handle = tile?.querySelector<HTMLElement>(selector);
  if (handle !== undefined && handle !== null && document.activeElement !== handle) {
    handle.focus();
  }
}

export function useKeys(
  grid: RefObject<HTMLElement | null>,
  components: readonly Component[],
  edit: SendOp | undefined,
): Keys {
  const [said, setSaid] = useState("");
  const focus = useRef<Focus>(undefined);
  // A move puts the component's element elsewhere in the page, which can take the focus from it.
  useLayoutEffect(() => {
    const requested = focus.current;
    focus.current = undefined;
    const active = document.activeElement;
    if (requested !== undefined && (active === document.body || active === requested.before)) {
      focusAgain(grid.current, requested);
    }
  }, [grid, components]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const handle = handleAt(event.target, components);
    const outcome = handle === undefined ? undefined : outcomeOf(handle, components, event);
    if (edit === undefined || handle === undefined || outcome === undefined) {
      return;
    }
    event.preventDefault();
    const { block, component, part } = handle;
    if (samePlace(block, outcome.to)) {
      setSaid(`${nameOf(component)} can't go further that way.`);
      return;
    }
    focus.current = { id: block.id, part, before: document.activeElement };
    send(edit, block, outcome.aim);
    setSaid(outcome.said);
  };
  const onDoubleClick = (event: MouseEvent<HTMLElement>): void => {
    const handle = handleAt(event.target, components);
    const tile =
      handle === undefined || grid.current === null
        ? undefined
        : tileOf(grid.current, handle.block.id);
    if (edit === undefined || handle?.part !== "bottom" || tile === undefined) {
      return;
    }
    const { block, component } = handle;
    const h = fittedHeight(tile, smallestSize(component.type));
    if (h === undefined || h === block.h) {
      setSaid(`${nameOf(component)} already fits its content.`);
      return;
    }
    void edit({ op: "layout.resize", id: block.id, h });
    setSaid(`${nameOf(component)} fitted to its content: ${sizeLabel({ ...block, h })}.`);
  };
  return { onKeyDown, onDoubleClick, said };
}
