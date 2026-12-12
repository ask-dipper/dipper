// Turns reduced motion on for a test, as a person's system setting does, so charts draw still
// (draw-in.tsx). The spies and getter stubs are restored after each test.
import { vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";

export function reduceMotion(): void {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = real(query);
    if (query.includes("prefers-reduced-motion")) {
      spyOnGetter(list, "matches").mockReturnValue(true);
    }
    return list;
  });
}
