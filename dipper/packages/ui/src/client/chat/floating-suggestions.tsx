// A composer inside a scrolling widget has no room for a menu of its own. Keep its caret and
// keyboard handling in place while showing the suggestions on the more spacious side.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

function position(anchor: HTMLDivElement, layer: HTMLDivElement): void {
  const { width, left, top, bottom } = anchor.getBoundingClientRect();
  const below = top < 306 && window.innerHeight - bottom > top;
  layer.toggleAttribute("data-below", below);
  layer.style.left = `${String(left)}px`;
  layer.style.top = `${String(below ? bottom + 8 : top)}px`;
  layer.style.width = `${String(width)}px`;
  const room = (below ? window.innerHeight - bottom : top) - 16;
  layer.style.setProperty("--suggestion-height", `${String(Math.max(0, room))}px`);
  layer.hidden = !anchor.contains(document.activeElement) || bottom < 0 || top > window.innerHeight;
}

export function FloatingSuggestions({
  anchor,
  children,
}: {
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = anchor.current;
    const layer = ref.current;
    if (!node || !layer) {
      return undefined;
    }
    const measure = (): void => {
      position(node, layer);
    };
    const onFocus = (): void => {
      queueMicrotask(measure);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("scroll", measure, { capture: true, signal });
    window.addEventListener("resize", measure, { signal });
    node.addEventListener("focusin", onFocus, { signal });
    node.addEventListener("focusout", onFocus, { signal });
    measure();
    return () => {
      controller.abort();
      resize.disconnect();
    };
  }, [anchor]);
  return createPortal(
    <div
      ref={ref}
      className="fixed z-50 h-0 [&_[role=listbox]]:max-h-[min(18rem,var(--suggestion-height))] data-below:[&_[role=listbox]]:top-full data-below:[&_[role=listbox]]:bottom-auto"
    >
      {children}
    </div>,
    document.body,
  );
}
