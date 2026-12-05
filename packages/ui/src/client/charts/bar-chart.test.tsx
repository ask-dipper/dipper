// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { sizeCharts } from "../../../test/client/components/sized-observer.ts";
import { BarChart } from "./bar-chart.tsx";
import { Bar } from "./bar.tsx";
import { useChart } from "./chart-context.tsx";

// happy-dom has no SVG coordinates. Hover inside the second band of a 400 px chart.
vi.mock(import("@visx/event"), async (original) => ({
  ...(await original()),
  localPoint: vi.fn().mockReturnValue({ x: 310, y: 10 }),
}));
beforeEach(reduceMotion);
beforeEach(sizeCharts);

function HoverPoint() {
  const { tooltipData } = useChart();
  return (
    tooltipData && (
      <circle
        aria-label={String(tooltipData.point["name"])}
        cx={tooltipData.xPositions?.["b"]}
        cy={tooltipData.yPositions["b"]}
      />
    )
  );
}

it("places the hover point at the top center of the selected grouped bar", async () => {
  const data = [
    { name: "First", a: 2, b: 3 },
    { name: "Second", a: 4, b: 5 },
  ];
  const { container } = render(
    <BarChart data={data} animationDuration={0}>
      <Bar dataKey="a" fill="red" />
      <Bar dataKey="b" fill="blue" />
      <HoverPoint />
    </BarChart>,
  );
  const bar = await waitFor(() => {
    const last = container.querySelectorAll('rect[fill="blue"]').item(1);
    expect(last).toBeTruthy();
    return last;
  });
  await waitFor(() => {
    fireEvent.mouseMove(bar);
    expect(screen.getByLabelText("Second")).toBeTruthy();
  });
  const point = screen.getByLabelText("Second");
  expect(Number(point.getAttribute("cx"))).toBeCloseTo(
    Number(bar.getAttribute("x")) + Number(bar.getAttribute("width")) / 2,
  );
  expect(Number(point.getAttribute("cy"))).toBeCloseTo(Number(bar.getAttribute("y")));
});
