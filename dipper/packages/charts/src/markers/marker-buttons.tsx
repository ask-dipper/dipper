"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useChartStable, usePortalContainer } from "../chart-context.tsx";

interface MarkerButton {
  readonly key: string;
  /** Where the marker sits across the plot, and above it. */
  readonly x: number;
  readonly y: number;
  /** What the marker marks, for a screen reader. */
  readonly label: string;
  readonly onFocus: () => void;
}

interface MarkerButtonsProps {
  readonly label: string;
  readonly buttons: readonly MarkerButton[];
  readonly size: number;
  readonly onBlur: () => void;
}

const STEPS: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowLeft: (index) => index - 1,
  ArrowRight: (index) => index + 1,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * The keyboard's way to the markers. The plot's SVG is hidden from screen readers, so these sit
 * over it. They are one tab stop, and arrow keys move between them. The pointer passes through to
 * the markers themselves.
 */
export function MarkerButtons({ label, buttons, size, onBlur }: MarkerButtonsProps): ReactNode {
  const { containerRef, margin } = useChartStable();
  const container = usePortalContainer(containerRef);
  const group = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string>();
  if (container === null) {
    return null;
  }
  const stop = buttons.find(({ key }) => key === current) ?? buttons[0];
  const move = (event: KeyboardEvent, index: number): void => {
    const next = STEPS[event.key]?.(index, buttons.length);
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    // The chart around the plot reads arrow keys too.
    event.stopPropagation();
    group.current?.querySelectorAll("button")[next]?.focus();
  };
  return createPortal(
    <div aria-label={label} ref={group} role="group">
      {buttons.map(({ key, x, y, label: name, onFocus }, index) => (
        <button
          aria-label={name}
          className="pointer-events-none absolute rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          key={key}
          onBlur={onBlur}
          onFocus={() => {
            setCurrent(key);
            onFocus();
          }}
          onKeyDown={(event) => {
            move(event, index);
          }}
          style={{
            left: x + margin.left - size / 2,
            top: y + margin.top - size / 2,
            width: size,
            height: size,
          }}
          tabIndex={key === stop?.key ? 0 : -1}
          type="button"
        />
      ))}
    </div>,
    container,
  );
}
