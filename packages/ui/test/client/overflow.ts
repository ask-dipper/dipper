// Layout for component tests, which happy-dom doesn't do: how wide text is, and whether the screen
// can hover.
import { vi } from "vitest";

/**
 * Gives every element a width of 8 pixels a character of its text and room for 288, so text of
 * more than 36 characters overflows. vi.restoreAllMocks() takes it back.
 */
export function overflowPast36(): void {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function width(
    this: HTMLElement,
  ) {
    return this.textContent.length * 8;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(288);
}

/** A screen that is touched, which has no hover. */
export function touchScreen(): void {
  const ask = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = ask(query);
    vi.spyOn(list, "matches", "get").mockReturnValue(query === "(hover: none)");
    return list;
  });
}
