// A single-line display figure that scales its font size down to stay inside its container's width
// instead of overflowing or clipping, and re-checks whenever its text or container width changes.
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Smallest font size a fitted figure will shrink to, so it stays legible. */
const MIN_FONT_PX = 12;

interface FitValueProps {
  /** The final text string, used to re-run measurement whenever the displayed value changes. */
  readonly text: string;
  /** The unscaled font size in pixels, used as a fallback when computed styles aren't loaded. */
  readonly baseSize: number;
  readonly className: string;
  readonly title?: string | undefined;
  readonly children: ReactNode;
}

/** Measures `content` inside `container` and shrinks `container`'s font size until it fits. */
function fitToContainer(
  container: HTMLParagraphElement,
  content: HTMLSpanElement,
  baseSize: number,
): void {
  container.style.fontSize = "";
  const available = container.clientWidth;
  const needed = content.scrollWidth;
  if (available <= 0 || needed <= available) {
    return;
  }
  const computed = Number.parseFloat(getComputedStyle(container).fontSize);
  const start = Number.isFinite(computed) && computed > 0 ? computed : baseSize;
  let next = Math.max(MIN_FONT_PX, Math.floor((start * available) / needed));
  container.style.fontSize = `${String(next)}px`;
  while (content.scrollWidth > available && next > MIN_FONT_PX) {
    next -= 1;
    container.style.fontSize = `${String(next)}px`;
  }
}

export function FitValue({ text, baseSize, className, title, children }: FitValueProps): ReactNode {
  const containerRef = useRef<HTMLParagraphElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (container === null || content === null) {
      return undefined;
    }
    let active = true;
    const fit = (): void => {
      if (active) {
        fitToContainer(container, content, baseSize);
      }
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    observer?.observe(container);
    if ("fonts" in document) {
      void document.fonts.ready.then(fit);
    }
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [text, baseSize]);

  return (
    <p
      ref={containerRef}
      title={title}
      className={`w-full min-w-0 overflow-hidden whitespace-nowrap ${className}`}
    >
      <span ref={contentRef} className="inline-block">
        {children}
      </span>
    </p>
  );
}
