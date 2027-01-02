import { expect, it } from "bun:test";
import { cssFontFamily } from "./use-slide-fonts.ts";

it("writes a family CSS takes, even one with a number in its name", () => {
  expect(cssFontFamily("Source Sans 3:wght@400;700")).toBe('"Source Sans 3"');
  expect(cssFontFamily("'Press Start 2P', monospace")).toBe('"Press Start 2P"');
  // Quoted, a generic family would name a font of that name.
  expect(cssFontFamily("sans-serif")).toBe("sans-serif");
});
