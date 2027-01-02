import type { Slides, WorkspaceSlideLibrary } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { insertSlideAfter } from "./deck-ops.ts";

it("adds a layout's slide with a mark for each live number the deck can't read", () => {
  const at = { x: 80, y: 80, w: 900, h: 80 };
  const content = "{{has.orders.count}} of {{ gone.orders.count }} orders";
  const elements = [{ id: "say", kind: "text" as const, at, content }];
  const library: WorkspaceSlideLibrary = {
    version: 1,
    themes: [],
    layouts: [{ id: "said", label: "Said", description: "", elements }],
  };
  const deck: Slides = { version: 1, slides: [{ id: "s1", elements: [] }] };
  const { next } = insertSlideAfter(
    deck,
    0,
    { id: "said", from: "company" },
    { library, datasets: ["has"] },
  );
  expect(next.slides[1]?.elements).toMatchObject([{ content: "{{has.orders.count}} of … orders" }]);
  expect(elements[0]?.content).toBe(content);
});
