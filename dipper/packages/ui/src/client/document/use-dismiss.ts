// Closes a document popover on a press outside it, or on Escape.
import { useEffect, useEffectEvent } from "react";

/**
 * While `active`, calls `onOutside` for a press outside every element `inside` selects, and
 * `onEscape` for Escape. Leave `onEscape` out where the popover handles the key itself.
 */
export function useDismiss(
  inside: string,
  onOutside: () => void,
  onEscape?: () => void,
  active = true,
): void {
  const onMouseDown = useEffectEvent((event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(inside) === null) {
      onOutside();
    }
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && onEscape !== undefined) {
      event.preventDefault();
      onEscape();
    }
  });
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const mouseDown = (event: MouseEvent): void => {
      onMouseDown(event);
    };
    const keyDown = (event: KeyboardEvent): void => {
      onKeyDown(event);
    };
    window.addEventListener("mousedown", mouseDown);
    window.addEventListener("keydown", keyDown);
    return () => {
      window.removeEventListener("mousedown", mouseDown);
      window.removeEventListener("keydown", keyDown);
    };
  }, [active]);
}
