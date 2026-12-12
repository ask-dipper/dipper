import { expect, it } from "bun:test";
import { loadAnswerParser, pointedIn, tagged, untagged } from "./answer-tags.ts";

const SPAN = "See [the chart](component:by_week) and `[not a link](component:in_code)`.";
const INDENTED = `${SPAN}\n\n    [indented](component:in_block)\n`;

it("finds code by its backticks until the Markdown parser loads, then as CommonMark reads it", async () => {
  // Text without a link never needs the parser.
  expect(untagged("Plain `code` here.")).toBe("Plain `code` here.");
  expect(pointedIn(SPAN)).toEqual(["by_week"]);
  expect(untagged("```\n[still arriving](app:sales)")).toBe("```\n[still arriving](app:sales)");
  // Only the parser knows an indented block is code.
  expect(pointedIn(INDENTED)).toEqual(["by_week", "in_block"]);
  await loadAnswerParser();
  expect(pointedIn(INDENTED)).toEqual(["by_week"]);
  expect(untagged(SPAN)).toBe("See the chart and `[not a link](component:in_code)`.");
  expect(tagged(SPAN)).toContain("`[not a link](component:in_code)`");
  expect(tagged(SPAN)).toContain('<pointer to="by_week" n="0">the chart</pointer>');
});
