import { expect, it } from "bun:test";
import { optionProblem, optionValues } from "./custom.ts";

it("gives an option named constructor its own value, or its default", () => {
  const declared = { constructor: { type: "text", title: "Team", default: "Ferrari" } } as const;
  expect(optionValues(declared)).toEqual({ constructor: "Ferrari" });
  expect(optionValues(declared, { constructor: "Haas" })).toEqual({ constructor: "Haas" });
});

it("says which numbers fit, naming only the limits there are", () => {
  const goal = { type: "number", title: "Goal" } as const;
  expect(optionProblem({ ...goal, min: 1 }, 0)).toBe("needs a number of 1 or more");
  expect(optionProblem({ ...goal, max: 9 }, 10)).toBe("needs a number of 9 or less");
  expect(optionProblem({ ...goal, min: 1, max: 9 }, 10)).toBe("needs a number from 1 to 9");
  expect(optionProblem(goal, -10)).toBeUndefined();
});
