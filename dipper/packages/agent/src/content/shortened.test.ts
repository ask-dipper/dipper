import { expect, it } from "bun:test";
import { shortened } from "./shortened.ts";

it("cuts long text to the most characters, and never through an emoji", () => {
  expect(shortened("Sales", 5)).toBe("Sales");
  expect(shortened("Sales rose", 7)).toBe("Sales…");
  expect(shortened("Sales 📈 rose", 8)).toBe("Sales…");
  expect(shortened("Sales 📈 rose", 9)).toBe("Sales 📈…");
});
