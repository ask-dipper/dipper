import { expect, it } from "bun:test";
import { seriesColors } from "./series-colors.ts";

it("gives a value the slot the theme gives it, and others the next free ones", () => {
  const color = seriesColors({ "orders.channel": { Email: 1, Web: 3 } });
  expect(color("Web", "orders.channel")).toBe("var(--chart-3)");
  expect(color("Store", "orders.channel")).toBe("var(--chart-2)");
  expect(color("Phone", "orders.channel")).toBe("var(--chart-4)");
  expect(color("Store", "orders.channel")).toBe("var(--chart-2)");
  expect(color("Revenue")).toBe("var(--chart-1)");
  expect(color("constructor")).toBe("var(--chart-2)");
});

it("puts values past the eighth in the color for the rest", () => {
  const color = seriesColors({});
  const drawn = Array.from({ length: 9 }, (_, i) => color(String(i)));
  expect(drawn.at(7)).toBe("var(--chart-8)");
  expect(drawn.at(8)).toBe("var(--chart-other)");
});
