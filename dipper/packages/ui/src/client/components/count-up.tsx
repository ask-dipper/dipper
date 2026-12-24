// A number that counts up to its value (DESIGN.md, "Motion"): from zero, once, the first time it
// shows on a page, as a chart draws in (draw-in.tsx). With reduced motion on, as in an export's
// browser, it shows its value at once.
import { animate } from "motion/react";
import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EASE } from "../motion.ts";
import { useDrawIn } from "./draw-in.tsx";

interface CountUpProps {
  /** The number's name on its page, by which the page remembers it has counted. */
  readonly id?: string | undefined;
  readonly value: number;
  /** A figure as the number writes it, such as "$41,280". */
  readonly written: (value: number) => string;
}

/** The most decimal places a count steps by. */
const MOST_PLACES = 6;

/** How many decimal places `value` is written to: none for 1184, two for 34.86. */
function placesOf(value: number): number {
  const decimals = /\.(\d+)$/.exec(String(value))?.[1] ?? "";
  return Math.min(decimals.length, MOST_PLACES);
}

export function CountUp({ id, value, written }: CountUpProps): ReactNode {
  const reveal = useDrawIn(id);
  const [counting, setCounting] = useState(reveal > 0);
  const figure = useRef<HTMLSpanElement>(null);

  /**
   * Counts from zero to the value it had when it started, writing each figure on the page. It
   * steps by the value's own precision, so a count of orders never passes through a fraction.
   */
  const count = useEffectEvent(() => {
    const places = placesOf(value);
    const write = (now: number): void => {
      if (figure.current !== null) {
        figure.current.textContent = written(Number(now.toFixed(places)));
      }
    };
    write(0);
    return animate(0, value, {
      duration: reveal / 1000,
      ease: EASE,
      onUpdate: write,
      onComplete: () => {
        setCounting(false);
      },
    });
  });

  // Before the first paint, so the value never shows ahead of its count.
  useLayoutEffect(() => {
    if (reveal === 0) {
      return undefined;
    }
    const counted = count();
    return () => {
      counted.stop();
    };
  }, [reveal]);

  return (
    <span className="relative inline-block">
      {/* The value is on the page throughout: it holds the number's width, so nothing beside it
          moves when the count lands, and it is what a screen reader says. */}
      <span className={counting ? "opacity-0" : undefined}>{written(value)}</span>
      {counting ? <span ref={figure} aria-hidden className="absolute top-0 left-0" /> : null}
    </span>
  );
}
