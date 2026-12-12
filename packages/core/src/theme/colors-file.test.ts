import { describe, expect, it } from "bun:test";
import { parseColorsFile } from "./colors-file.ts";

/** The problems found in a colors.yaml, joined, or "" if it's valid. */
function problemsIn(text: string): string {
  const parsed = parseColorsFile(text);
  return "problems" in parsed ? parsed.problems.join("\n") : "";
}

describe("parseColorsFile", () => {
  it("reads each dimension's mapped values", () => {
    const text = "orders.channel:\n  Email: 1\n  Paid social: 3\ncustomers.region:\n  West: 8\n";
    expect(parseColorsFile(text)).toEqual({
      value: { "orders.channel": { Email: 1, "Paid social": 3 }, "customers.region": { West: 8 } },
    });
  });

  it("reads an empty file as mapping nothing", () => {
    expect(parseColorsFile("# Nothing mapped yet.\n")).toEqual({ value: {} });
  });

  it("refuses a slot outside 1 to 8", () => {
    expect(problemsIn("orders.channel:\n  Email: 9\n  Retail: 1.5\n")).toMatch(
      /\/orders\.channel\/Email .*\/orders\.channel\/Retail /,
    );
  });

  it("refuses a key that isn't a dimension such as orders.channel", () => {
    expect(problemsIn("channel:\n  Email: 1\n")).toContain("/channel");
  });

  it("refuses two values mapped to one slot, since a chart showing both couldn't tell them apart", () => {
    expect(parseColorsFile("orders.channel:\n  Email: 3\n  Paid social: 3\n  Retail: 1\n")).toEqual(
      {
        problems: [
          "orders.channel maps Email and Paid social to slot 3. Each slot holds one value per dimension.",
        ],
      },
    );
  });

  it("refuses text that isn't YAML", () => {
    expect(problemsIn("orders.channel: [\n")).toContain("line 2");
  });
});
