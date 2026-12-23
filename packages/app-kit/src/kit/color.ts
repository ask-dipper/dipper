// Colors for code that draws its own marks.
import { useLayoutEffect, useState } from "react";

/**
 * A color a canvas can draw, for libraries that don't read CSS variables: resolveColor of
 * "var(--theme-text)" is rgb(31, 36, 48) in light mode. Resolve again when the mode changes
 * (useDarkMode).
 */
export function resolveColor(color: string): string {
  const probe = document.createElement("span");
  probe.style.color = color;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}

/** Whether the person has dark mode on, which can change while the card is open. */
export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
    };
  }, []);
  return dark;
}

/** The lightness, from 0 to 100, at which near-black and white text read equally well. */
const EVEN = 49.4;

/** Near-black (8) or white (100), whichever reads better on `fill` over a card this light. */
function readableOver(fill: string, card: number): string {
  const lightness = `l * alpha + ${String(card)} * (1 - alpha)`;
  return `lab(from ${fill} clamp(8, (${String(EVEN)} - (${lightness})) * 1000, 100) 0 0 / 1)`;
}

/**
 * The color for text on a fill: near-black or white, whichever reads better. The fill is any CSS
 * color, such as var(--chart-1), or one a card shows through. The browser works it out, so it
 * follows light and dark mode by itself. For a canvas, pass it to resolveColor.
 */
export function textOn(fill: string): string {
  // The card is white in light mode, and nearly black in dark mode.
  return `light-dark(${readableOver(fill, 100)}, ${readableOver(fill, 9)})`;
}
