import { expect, it } from "bun:test";
import { startersFor } from "./starters.ts";

const where = { apps: [], metrics: [], skills: [], editor: false, roll: 0 };

it("prioritizes the open app and limits suggestions to three", () => {
  const open = { title: "Sales", components: ["Orders"] };
  expect(startersFor({ ...where, open, editor: true })).toEqual([
    "Tell me how Sales is going",
    "I'd like to make a change to this app",
    'Explain "Orders"',
  ]);
});
