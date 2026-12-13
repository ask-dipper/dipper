import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import { reduceMotion } from "../components/reduced-motion.ts";
import { sizeCharts } from "../components/sized-observer.ts";
import { BarActions, BarChart, Bar, XAxis, useChart } from "@dipper/charts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

/** happy-dom lacks SVG point transforms. Give Visx a borderless box at the origin. */
function hoverBar(bar: Element, clientX: number) {
  const svg = bar.closest("svg");
  if (svg) {
    svg.getScreenCTM = () => null;
  }
  Object.defineProperties(bar, { clientLeft: { value: 0 }, clientTop: { value: 0 } });
  fireEvent.mouseMove(bar, { clientX, clientY: 10 });
}

function ValueDomain() {
  const { yScale } = useChart();
  return <text>{yScale.domain().join(", ")}</text>;
}

it("keeps the existing rounded bounds for bars whose values are all zero", async () => {
  const data = [{ name: "First", a: 0 }];
  const chart = (orientation: "horizontal" | "vertical", stacked: boolean) => (
    <BarChart data={data} animationDuration={0} orientation={orientation} stacked={stacked}>
      <Bar dataKey="a" />
      <ValueDomain />
    </BarChart>
  );
  const { rerender } = render(chart("vertical", false));
  expect(await screen.findByText("0, 110")).toBeDefined();
  rerender(chart("horizontal", false));
  expect(screen.getByText("0, 120")).toBeDefined();
  rerender(chart("vertical", true));
  expect(screen.getByText("0, 120")).toBeDefined();
});

it.each(["vertical", "horizontal"] as const)(
  "caps the gap toward zero at the segment's size in a %s negative stack",
  async (orientation) => {
    const data = [{ name: "Refunds", a: -10, b: -5, c: -0.001 }];
    const { container } = render(
      <BarChart data={data} orientation={orientation} stacked animationDuration={0}>
        <Bar dataKey="a" stackGap={1} />
        <Bar dataKey="b" stackGap={1} />
        <Bar dataKey="c" stackGap={1} />
      </BarChart>,
    );
    const bars = await waitFor(() => {
      const found = container.querySelectorAll("rect[data-bar-index]");
      expect(found).toHaveLength(3);
      return found;
    });
    const vertical = orientation === "vertical";
    const start = (i: number) => Number(bars.item(i).getAttribute(vertical ? "y" : "x"));
    const size = (i: number) => Number(bars.item(i).getAttribute(vertical ? "height" : "width"));
    const gap = vertical ? start(1) - start(0) - size(0) : start(0) - start(1) - size(1);
    expect(gap).toBeCloseTo(1);
    expect(size(2)).toBe(0);
  },
);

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

it("skips measuring labels when the selected bands already allow the widest slot", async () => {
  const measure = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  const data = Array.from({ length: 12 }, (_, index) => ({ name: `Group ${String(index)}`, a: 2 }));
  render(
    <BarChart data={data} animationDuration={0}>
      <Bar dataKey="a" />
      <XAxis maxLabels={3} />
    </BarChart>,
  );
  await screen.findByText("Group 0");
  expect(screen.getAllByText(/^Group /u).map((node) => node.textContent)).toEqual([
    "Group 0",
    "Group 4",
    "Group 8",
  ]);
  expect(measure).not.toHaveBeenCalled();
});

it("leaves room for a long label even if it lands between the selected bands", async () => {
  const data = Array.from({ length: 12 }, (_, index) => ({
    name: index === 2 ? "A label longer than the slot" : `Row ${String(index)}`,
    a: 2,
  }));
  render(
    <BarChart data={data} animationDuration={0} margin={{ left: 0, right: 0, bottom: 0, top: 0 }}>
      <Bar dataKey="a" />
      <XAxis maxLabels={8} labelSlot={140} />
    </BarChart>,
  );
  await screen.findByText("Row 0");
  expect(screen.getAllByText(/^Row /u).map((node) => node.textContent)).toEqual([
    "Row 0",
    "Row 5",
    "Row 10",
  ]);
});

it("highlights a group across gaps without rebuilding the actions on every bar", async () => {
  const data = [
    { name: "First", a: 2 },
    { name: "Second", a: 4, b: 5 },
  ];
  const actionFor = vi.fn((index: number, key: string) => ({
    label: `${key}-${String(index)}`,
    select: vi.fn(),
  }));
  const { container } = render(
    <BarActions.Provider value={actionFor}>
      <BarChart data={data} animationDuration={0}>
        <Bar dataKey="a" />
        <Bar dataKey="b" />
        <HoverPoint />
      </BarChart>
    </BarActions.Provider>,
  );
  const first = await screen.findByLabelText("a-0");
  const bar = screen.getByLabelText("a-1");
  actionFor.mockClear();
  hoverBar(first, 110);
  await screen.findByLabelText("First");
  hoverBar(bar, 310);
  await screen.findByLabelText("Second");
  expect(actionFor).not.toHaveBeenCalled();
  const highlighted = () => [...container.querySelectorAll('rect[fill-opacity="1"]')];
  expect(bar.parentElement?.getAttribute("fill-opacity")).toBe("0.3");
  expect(highlighted()).toEqual([bar, screen.getByLabelText("b-1")]);
  fireEvent.mouseLeave(bar);
  await waitFor(() => {
    expect(highlighted()).toHaveLength(0);
  });
  expect(bar.parentElement?.getAttribute("fill-opacity")).toBe("1");
  expect(actionFor).not.toHaveBeenCalled();
});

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
  hoverBar(bar, 310);
  const point = await screen.findByLabelText("Second");
  expect(Number(point.getAttribute("cx"))).toBeCloseTo(
    Number(bar.getAttribute("x")) + Number(bar.getAttribute("width")) / 2,
  );
  expect(Number(point.getAttribute("cy"))).toBeCloseTo(Number(bar.getAttribute("y")));
});
