// The deck page's own keys: arrows move through the slides, or move the selected element.
import type { Slide, SlideElement } from "@dipper/core/browser";
import { useEffect } from "react";
import { isTyping } from "../navigation/typing.ts";
import { movedBox } from "./deck-ops.ts";

/** Listens for presses meant for the deck: not typing, as in the chat, nor an open menu's. */
function useDeckKeys(on: boolean, onKey: (event: KeyboardEvent) => void): void {
  useEffect(() => {
    if (!on) {
      return undefined;
    }
    const listen = (event: KeyboardEvent): void => {
      const held = event.metaKey || event.ctrlKey || event.altKey;
      if (!held && !event.defaultPrevented && !isTyping(event.target)) {
        onKey(event);
      }
    };
    window.addEventListener("keydown", listen);
    return () => {
      window.removeEventListener("keydown", listen);
    };
  }, [on, onKey]);
}

const SLIDE_STEPS: ReadonlyMap<string, number> = new Map([
  ["ArrowDown", 1],
  ["PageDown", 1],
  ["ArrowUp", -1],
  ["PageUp", -1],
]);

/** Shows the next or previous slide. */
export function useSlideNavigationKeys(
  on: boolean,
  slides: readonly Slide[],
  activeIndex: number,
  onSelect: (id: string) => void,
): void {
  useDeckKeys(on && slides.length > 1, (event) => {
    const step = SLIDE_STEPS.get(event.key);
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    const next = slides[activeIndex + step];
    if (next !== undefined) {
      onSelect(next.id);
    }
  });
}

const NUDGES: ReadonlyMap<string, readonly [x: number, y: number]> = new Map([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

/** Moves, deletes or lets go of the selected element. */
export function useElementKeys(
  on: boolean,
  selected: SlideElement | undefined,
  onUpdate: (id: string, patch: Partial<SlideElement>) => void,
  onRemove: (id: string) => void,
  onClear: () => void,
): void {
  useDeckKeys(on, (event) => {
    if (selected === undefined) {
      return;
    }
    const nudge = NUDGES.get(event.key);
    if (event.key === "Escape") {
      onClear();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(selected.id);
    } else if (nudge !== undefined) {
      event.preventDefault();
      const step = event.shiftKey ? 24 : 8;
      const { at } = selected;
      onUpdate(selected.id, { at: movedBox(at, at.x + nudge[0] * step, at.y + nudge[1] * step) });
    }
  });
}
