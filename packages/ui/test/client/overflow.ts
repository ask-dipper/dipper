// Layout for component tests, which happy-dom doesn't do: how wide text is, and whether the screen
// can hover.
import { vi } from "bun:test";
import { spyOnGetter } from "../../../../scripts/test/stubs.ts";

/**
 * Gives every element a width of 8 pixels a character of its text and room for 288, so text of
 * more than 36 characters overflows. The getter stubs are restored after each test.
 */
export function overflowPast36(): void {
  spyOnGetter(HTMLElement.prototype, "scrollWidth").mockImplementation(function width(
    this: HTMLElement,
  ) {
    return this.textContent.length * 8;
  });
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(288);
}

/** A screen that is touched, which has no hover. */
export function touchScreen(): void {
  const ask = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = ask(query);
    spyOnGetter(list, "matches").mockReturnValue(query === "(hover: none)");
    return list;
  });
}
