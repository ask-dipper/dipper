import { expect, it } from "bun:test";
import { tokenNotes } from "./custom-tokens.ts";

it("names each token Dipper doesn't have, and what to use", async () => {
  const notes = await tokenNotes({
    "index.tsx": 'const fill = "var(--theme-surface, white)"; const text = "var(--theme-text)";',
    "look.css": ".a { color: var( --theme-ink ); background: var(--theme-surface); }",
  });
  expect(notes).toHaveLength(2);
  expect(notes[0]).toStartWith("index.tsx uses --theme-surface, which isn't a Dipper token");
  expect(notes[1]).toStartWith("look.css uses --theme-ink and --theme-surface, which aren't");
  expect(notes[0]).toContain("var(--theme-card)");
});

it("leaves alone real tokens, the code's own, and names the code puts together", async () => {
  expect(
    await tokenNotes({
      "index.tsx": "const color = `var(--theme-series-${slot})`;",
      "look.css": ".a { --theme-mine: red; color: var(--theme-mine); fill: var(--theme-card); }",
      "options.json": '{ "help": "var(--theme-nothing)" }',
    }),
  ).toEqual([]);
});
