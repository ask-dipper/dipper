// The pointer's side of a drag or a resize (concept/apps.md#layout). A press on a component's
// title bar, grip or resize handle starts a gesture, and the window is listened to until the
// pointer lets go, so the gesture carries on outside the layout. Release sends the op, and Escape
// or a cancelled pointer puts everything back.
import { blocksOf, smallestSize, type Component } from "@dipper/core/browser";
import type { SendOp } from "../../data/app-edit.ts";
import { follow } from "./follow.ts";
import { gripped, pressed, samePlace, stepped, type Edges, type Gesture } from "./gestures.ts";
import { startsDrag } from "./handle.ts";
import { measure, type Point } from "./metrics.ts";
import { edgesOf, placedIn, tileOf, type Placed } from "./tiles.ts";

/** What a press landed on: a component's tile, and the resize handle in it if it hit one. */
interface Press extends Placed {
  readonly tile: HTMLElement;
  readonly edges: Edges | undefined;
}

function pressOn(target: Element, components: readonly Component[]): Press | undefined {
  const tile = target.closest<HTMLElement>("[data-tile]");
  const placed = placedIn(tile, components);
  if (tile === null || placed === undefined) {
    return undefined;
  }
  const edges = edgesOf(target.closest("[data-resize]"));
  return edges !== undefined || startsDrag(target, tile) ? { tile, ...placed, edges } : undefined;
}

/** The gesture a press starts. */
function begin({ tile, component, block, edges }: Press, pointer: Point): Gesture {
  const box = tile.getBoundingClientRect();
  if (edges === undefined) {
    return pressed(block, pointer, { x: box.left, y: box.top });
  }
  const corner = { x: box.right, y: box.bottom };
  return gripped(block, edges, smallestSize(component.type), { pointer, corner });
}

/** The op a finished gesture ends in, or none when it left the component where it was. */
function send(edit: SendOp, { kind, start, aim, target }: Gesture): void {
  if (samePlace(start, target)) {
    return;
  }
  const { id } = start;
  if (kind === "move") {
    // What the drag asked for, which the op places as the page showed it.
    void edit({ op: "layout.move", id, x: aim.x, y: aim.y });
    return;
  }
  const w = target.w === start.w ? {} : { w: target.w };
  const h = target.h === start.h ? {} : { h: target.h };
  void edit({ op: "layout.resize", id, ...w, ...h });
}

/** Swallows the click that follows a drag's release, so dropping a component by its title opens nothing. */
function swallowClick(): void {
  const swallow = (event: MouseEvent): void => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  // The click comes right after the release, or not at all.
  setTimeout(() => {
    window.removeEventListener("click", swallow, { capture: true });
  }, 0);
}

/** Calls `step`, `end` and `cancel` from the window until the returned function is called. */
function listen(
  pointerId: number,
  on: {
    readonly step: (pointer: Point) => void;
    readonly again: () => void;
    readonly end: () => void;
    readonly cancel: () => void;
  },
): () => void {
  const onlyHeld = (doIt: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) {
      doIt(event);
    }
  };
  const move = onlyHeld((event) => {
    on.step({ x: event.clientX, y: event.clientY });
  });
  const key = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      on.cancel();
    }
  };
  const controller = new AbortController();
  const { signal } = controller;
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener("pointerup", onlyHeld(on.end), { signal });
  window.addEventListener("pointercancel", onlyHeld(on.cancel), { signal });
  window.addEventListener("keydown", key, { signal, capture: true });
  // The page can scroll under a pointer that stays still.
  window.addEventListener("scroll", on.again, { signal, capture: true, passive: true });
  return () => {
    controller.abort();
  };
}

/** The page as the layout last drew it. */
export interface Page {
  readonly grid: HTMLElement | null;
  readonly components: readonly Component[];
  /** The ops a gesture ends in, or undefined where nothing can be dragged. */
  readonly edit: SendOp | undefined;
}

/** Draws the layout around a gesture, or as it is once the gesture is over. */
type Show = (gesture: Gesture | undefined) => void;

/** A press with the main button, or a touch. */
interface Pressed {
  readonly target: EventTarget | null;
  readonly button: number;
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly preventDefault: () => void;
}

/** One layout's gestures: at most one at a time, from its press to its release. */
export class Pointer {
  readonly #show: Show;
  #page: Page = { grid: null, components: [], edit: undefined };
  #live: Gesture | undefined;
  #stop: (() => void) | undefined;

  constructor(show: Show) {
    this.#show = show;
  }

  /** Tells the pointer what the layout drew, for its next step to go by. */
  readonly drew = (page: Page): void => {
    this.#page = page;
  };

  /** How far down the window the pointer of the gesture under way is. */
  readonly y = (): number | undefined => this.#live?.pointer.y;

  /** A press inside the layout, which starts a gesture when it lands on a handle. */
  readonly press = (event: Pressed): void => {
    const grid = this.#page.grid;
    const can = this.#page.edit !== undefined && event.button === 0 && this.#live === undefined;
    if (!can || grid === null || measure(grid) === undefined) {
      return;
    }
    const { target } = event;
    const press = target instanceof Element ? pressOn(target, this.#page.components) : undefined;
    if (press === undefined) {
      return;
    }
    const gesture = begin(press, { x: event.clientX, y: event.clientY });
    this.#live = gesture;
    this.#stop = listen(event.pointerId, {
      step: this.#step,
      again: this.again,
      end: () => {
        this.#finish(true);
      },
      cancel: this.cancel,
    });
    if (gesture.kind === "resize") {
      // The press would otherwise start selecting text.
      event.preventDefault();
    }
  };

  /** The same pointer over a page that moved under it, as after a scroll. */
  readonly again = (): void => {
    if (this.#live !== undefined) {
      this.#step(this.#live.pointer);
    }
  };

  /** Ends the gesture under way and sends nothing. */
  readonly cancel = (): void => {
    this.#finish(false);
  };

  /** Puts the held tile under the pointer, once the layout has drawn it at its target. */
  readonly settle = (): void => {
    const grid = this.#page.grid;
    const metrics = grid === null ? undefined : measure(grid);
    const tile =
      grid === null || this.#live === undefined ? undefined : tileOf(grid, this.#live.start.id);
    if (this.#live !== undefined && metrics !== undefined && tile !== undefined) {
      follow(tile, this.#live, metrics);
    }
  };

  readonly #step = (pointer: Point): void => {
    const gesture = this.#live;
    const grid = this.#page.grid;
    const metrics = grid === null ? undefined : measure(grid);
    if (gesture === undefined || metrics === undefined) {
      return;
    }
    const next = stepped(gesture, blocksOf([...this.#page.components]), metrics, pointer);
    this.#live = next;
    const shows =
      next.moving !== gesture.moving ||
      !samePlace(next.target, gesture.target) ||
      !samePlace(next.aim, gesture.aim);
    if (shows) {
      // The layout draws the others around the new target, then `settle` follows the pointer.
      this.#show(next);
    } else {
      this.settle();
    }
  };

  #finish(apply: boolean): void {
    const gesture = this.#live;
    this.#live = undefined;
    this.#stop?.();
    this.#stop = undefined;
    if (gesture?.moving !== true) {
      return;
    }
    this.#show(undefined);
    if (apply) {
      swallowClick();
      const edit = this.#page.edit;
      if (edit !== undefined) {
        send(edit, gesture);
      }
    }
  }
}
