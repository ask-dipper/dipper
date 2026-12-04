// @vitest-environment happy-dom
import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { showHostMode } from "../theme/mode.ts";
import { QueryView } from "./query-view.tsx";

afterEach(() => {
  showHostMode("light");
});

const result = {
  columns: [{ name: "orders.count", title: "Orders", type: "number" as const }],
  rows: [{ "orders.count": 12 }],
  truncated: false,
};
const theme = {
  chart: { light: { "--chart-1": "light-blue" }, dark: { "--chart-1": "dark-blue" } },
  colors: {},
};

const seriesColor = (): string | undefined =>
  document.querySelector("section")?.style.getPropertyValue("--chart-1");

test("draws with the series colors of the mode the host shows", () => {
  showHostMode("light");
  render(<QueryView result={result} theme={theme} timezone="America/New_York" />);
  expect(seriesColor()).toBe("light-blue");
  act(() => {
    showHostMode("dark");
  });
  expect(seriesColor()).toBe("dark-blue");
});

test("titles a table by its measures, as it titles a chart", () => {
  const table = {
    columns: [
      { name: "orders.channel", title: "Channel", type: "string" as const },
      { name: "orders.region", title: "Region", type: "string" as const },
      { name: "orders.count", title: "Orders", type: "number" as const },
      { name: "orders.returns", title: "Returns", type: "number" as const },
    ],
    rows: [{ "orders.channel": "web", "orders.region": "east", "orders.count": 3 }],
    truncated: false,
  };
  render(<QueryView result={table} theme={theme} timezone="America/New_York" />);
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Orders and returns");
});
