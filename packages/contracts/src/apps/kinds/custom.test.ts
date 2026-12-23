import { expect, it } from "bun:test";
import { optionValues } from "./custom.ts";

it("gives an option named constructor its own value, or its default", () => {
  const declared = { constructor: { type: "text", title: "Team", default: "Ferrari" } } as const;
  expect(optionValues(declared)).toEqual({ constructor: "Ferrari" });
  expect(optionValues(declared, { constructor: "Haas" })).toEqual({ constructor: "Haas" });
});
