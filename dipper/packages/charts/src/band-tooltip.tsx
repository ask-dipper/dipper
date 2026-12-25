import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { bandTooltipPosition } from "./band-tooltip-position.ts";

// Sankey strokes are sized in CSS pixels; the SVG path box can omit the stroke.
function paintedBounds(path: SVGPathElement, svg: SVGSVGElement, plot: DOMRect) {
  const band = path.getBoundingClientRect();
  const radius = Number(path.getAttribute("stroke-width")) / 2;
  const dx = radius * (svg.clientWidth > 0 ? plot.width / svg.clientWidth : 1);
  const dy = radius * (svg.clientHeight > 0 ? plot.height / svg.clientHeight : 1);
  return {
    left: band.left - dx,
    right: band.right + dx,
    top: band.top - dy,
    bottom: band.bottom + dy,
  };
}
function place(path: SVGPathElement, popup: HTMLDivElement) {
  const svg = path.ownerSVGElement;
  if (!svg) {
    return;
  }
  const plot = svg.getBoundingClientRect();
  const size = popup.getBoundingClientRect();
  const bounds = paintedBounds(path, svg, plot);
  const local = {
    left: bounds.left - plot.left,
    right: bounds.right - plot.left,
    top: bounds.top - plot.top,
    bottom: bounds.bottom - plot.top,
  };
  const p = bandTooltipPosition(local, plot, size);
  let left = plot.left + p.left,
    top = plot.top + p.top;
  if (
    p.top + size.height > plot.height ||
    left < 0 ||
    top < 0 ||
    left + size.width > window.innerWidth ||
    top + size.height > window.innerHeight
  ) {
    ({ left, top } = bandTooltipPosition(
      bounds,
      { width: window.innerWidth, height: window.innerHeight },
      size,
    ));
    top = Math.max(0, Math.min(top, window.innerHeight - size.height));
  }
  popup.style.left = `${String(left)}px`;
  popup.style.top = `${String(top)}px`;
}
function useBandPosition(path: SVGPathElement) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) {
      return;
    }
    const update = () => {
      place(path, popup);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(popup);
    if (path.ownerSVGElement) {
      observer.observe(path.ownerSVGElement);
    }
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [path]);
  return ref;
}
/** A noninteractive popup can sit over other marks without stealing their pointer events. */
export function BandTooltip({
  path,
  fromStage,
  from,
  toStage,
  to,
  unit,
  count,
}: {
  path: SVGPathElement;
  fromStage: string;
  from: string;
  toStage: string;
  to: string;
  unit: string;
  count: string | number;
}): ReactNode {
  const ref = useBandPosition(path);
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none fixed z-50 w-max max-w-[min(18rem,100vw)] rounded-control bg-popover px-3 py-2 text-caption font-medium text-popover-foreground shadow-pop tabular-nums wrap-anywhere"
    >
      <dl className="grid min-w-40 grid-cols-2 gap-x-7 gap-y-2">
        <div className="relative">
          <dt className="text-caption font-normal text-fg-2">{fromStage}</dt>
          <dd className="mt-0.5 text-body font-semibold">
            {from}
            <svg
              aria-hidden="true"
              className="absolute -right-5 bottom-1 size-3.5 text-fg-2"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M2 8h11m-5-5 5 5-5 5" />
            </svg>
          </dd>
        </div>
        <div>
          <dt className="text-caption font-normal text-fg-2">{toStage}</dt>
          <dd className="mt-0.5 text-body font-semibold">{to}</dd>
        </div>
        <div className="col-span-2 flex items-baseline justify-between gap-4 border-t border-line-faint pt-1.5">
          <dt className="font-normal text-fg-2 first-letter:uppercase">{unit}</dt>
          <dd className="text-body font-semibold tabular-nums">{count}</dd>
        </div>
      </dl>
    </div>,
    document.body,
  );
}
