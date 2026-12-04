// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarsPlot, ChartSkeleton, DotsPlot } from "./skeleton.tsx";
import { TileError } from "./tile-states.tsx";

describe("a skeleton", () => {
  it.each([
    ["bar chart", <ChartSkeleton key="bar" plot={<BarsPlot />} />],
    ["scatter plot", <ChartSkeleton key="scatter" plot={<DotsPlot />} />],
  ])("of a %s says Loading once, whatever it is made of", (_name, skeleton) => {
    render(skeleton);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Loading" })).toBeDefined();
  });
});

describe("TileError", () => {
  it("keeps the reason for screen readers only on a short tile", () => {
    render(<TileError message="Cube didn't answer." compact />);
    expect(screen.getByText("Cube didn't answer.").className).toBe("sr-only");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
