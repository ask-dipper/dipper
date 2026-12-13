import { act, fireEvent, render, screen } from "@testing-library/react";
import { scaleLinear, scaleTime } from "@visx/scale";
import { expect, it } from "bun:test";
import { useChartInteraction, timeX } from "@dipper/charts";

const domain = [new Date(0), new Date(1000)];
const data: Record<string, unknown>[] = [
  { date: domain[0], value: 0 },
  { date: domain[1], value: 100 },
];
const xAccessor = (row: Record<string, unknown>) => new Date(Number(row["date"]));
const timeScale = (width: number) => scaleTime<number>({ domain, range: [0, width] });
const xScale = timeScale(100);
const yScale = scaleLinear<number>({ domain: [0, 100], range: [100, 0] });
const lines = [{ dataKey: "value", stroke: "black", strokeWidth: 1 }];
const margin = { left: 10, top: 20, right: 0, bottom: 0 };

/** happy-dom has no SVG layout. Give Visx distinct bounds for the SVG and its target. */
function svgBounds(left: number) {
  return (node: SVGGraphicsElement | null): void => {
    if (node) {
      node.getScreenCTM = () => null;
      node.getBoundingClientRect = () => new DOMRect(left);
      Object.defineProperties(node, { clientLeft: { value: 0 }, clientTop: { value: 0 } });
    }
  };
}

const rootBounds = svgBounds(0);
const targetBounds = svgBounds(20);

function Plot({
  scale = xScale,
  mode,
}: {
  scale?: typeof xScale;
  mode: Parameters<typeof useChartInteraction>[0]["mode"];
}) {
  const { interactionHandlers, tooltipData } = useChartInteraction({
    x: timeX(scale, xAccessor),
    yScale,
    yScales: {},
    data,
    lines,
    margin,
    canInteract: true,
    mode,
  });
  return (
    <svg ref={rootBounds}>
      <g
        ref={targetBounds}
        {...interactionHandlers}
        data-testid="plot"
        data-hovered={tooltipData?.index}
      />
    </svg>
  );
}

/** Wait for the chart to draw its scheduled tooltip update, if any. */
const nextFrame = async () =>
  act(
    async () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );

it("picks the nearest scatter point in two dimensions and clears on leave", async () => {
  render(<Plot mode="scatter" />);
  const plot = screen.getByTestId("plot");
  fireEvent.mouseMove(plot, { clientX: 24, clientY: 20 });
  await nextFrame();
  expect(plot.getAttribute("data-hovered")).toBe("1");
  fireEvent.mouseLeave(plot);
  expect(plot.getAttribute("data-hovered")).toBeNull();
});

it("shows only the last move in a frame and cancels a pending move on leave", async () => {
  render(<Plot mode="time-series" />);
  const plot = screen.getByTestId("plot");
  const move = (clientX: number) => fireEvent.mouseMove(plot, { clientX, clientY: 20 });
  move(110);
  move(30);
  await nextFrame();
  expect(plot.getAttribute("data-hovered")).toBe("0");

  move(110);
  fireEvent.mouseLeave(plot);
  await nextFrame();
  expect(plot.getAttribute("data-hovered")).toBeNull();

  move(30);
  await nextFrame();
  expect(plot.getAttribute("data-hovered")).toBe("0");
});

it("resolves touch position relative to the SVG for hover", async () => {
  render(<Plot mode="time-series" />);
  const plot = screen.getByTestId("plot");
  fireEvent.touchStart(plot, {
    touches: [{ clientX: 90, clientY: 20 }],
  });
  await nextFrame();
  expect(plot.getAttribute("data-hovered")).toBe("1");
  fireEvent.touchEnd(plot);
  expect(plot.getAttribute("data-hovered")).toBeNull();
});

it.each([true, false])(
  "only repositions a time-series tooltip (time series: %s)",
  async (series) => {
    const mode = series ? "time-series" : "scatter";
    const { rerender } = render(<Plot mode={mode} />);
    const plot = screen.getByTestId("plot");
    // A series keeps the left row at a tie on x, though the pointer is nearer the right row on y.
    // A scatter plot picks the point nearest the pointer, here the first.
    fireEvent.mouseMove(
      plot,
      series ? { clientX: 80, clientY: 20 } : { clientX: 40, clientY: 120 },
    );
    await nextFrame();
    expect(plot.getAttribute("data-hovered")).toBe("0");
    rerender(<Plot mode={mode} scale={timeScale(80)} />);
    await nextFrame();
    expect(plot.getAttribute("data-hovered")).toBe(series ? "1" : "0");
  },
);
