// Turns reduced motion on for a test, as a person's system setting does, so charts draw still
// (draw-in.tsx). The setting goes back before the next test (vitest.config.ts).
import { vi } from "vitest";

export function reduceMotion(): void {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = real(query);
    if (query.includes("prefers-reduced-motion")) {
      vi.spyOn(list, "matches", "get").mockReturnValue(true);
    }
    return list;
  });
}
