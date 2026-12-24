// The kit's pieces as a component draws them. What needs a real browser's layout and colors, such
// as where a tooltip lands, is only looked at.
import { afterEach, expect, it } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  BarChart,
  EmptyState,
  Legend,
  LineChart,
  Slider,
  textOn,
  type ChartProps,
} from "./kit.tsx";
import { fit, nameLabels, tickLabels } from "./kit/labels.ts";

const PX = 7;
const measure = (text: string): number => text.length * PX;

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, writable: true });

let root: Root | undefined;
function draw(node: ReactNode): HTMLElement {
  const box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  act(() => {
    root?.render(node);
  });
  return box;
}
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  document.body.replaceChildren();
});

const dollars = (value: number): string =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const chart: ChartProps = {
  rows: [
    { product: "Weekend Hoodie", sales: 480_000, last: 300_000 },
    { product: null, sales: 120_000, last: null },
  ],
  x: "product",
  series: [
    { key: "sales", label: "Net revenue", color: "red" },
    { key: "last", label: "Last year", color: "gray", dashed: true },
  ],
  width: 400,
  height: 200,
  formatY: dollars,
};

const point = (svg: Element, type: string, pointerType: string, clientX = 0): void => {
  act(() => {
    svg.dispatchEvent(new PointerEvent(type, { pointerType, clientX, bubbles: true }));
  });
};
const tooltip = (box: Element): Element | null => box.querySelector("[role=tooltip]");
const plotted = (box: Element): Element => {
  const svg = box.querySelector("svg");
  if (svg === null) {
    throw new Error("No chart was drawn.");
  }
  return svg;
};

it("shortens thousands on the axis, in formatY's own words", () => {
  expect(tickLabels([0, 500, 250_000, 1_250_000], { formatY: dollars })).toEqual([
    "$0",
    "$500",
    "$250K",
    "$1.25M",
  ]);
  expect(tickLabels([-2000, 0], {})).toEqual(["-2K", "0"]);
  const cents = (value: number): string => `$${value.toFixed(2)}`;
  expect(tickLabels([0, 0.5, 100_000], { formatY: cents })).toEqual(["$0", "$0.50", "$100K"]);
  // Shortened, these would read alike.
  expect(tickLabels([1_000_100, 1_000_200], { formatY: dollars })).toEqual([
    "$1,000,100",
    "$1,000,200",
  ]);
  // The number written isn't the value, so its thousands aren't known.
  expect(tickLabels([2000], { formatY: (value) => `${String(value / 1000)} thousand` })).toEqual([
    "2 thousand",
  ]);
  expect(
    tickLabels([2000], { formatY: dollars, formatTick: (value) => `t${String(value)}` }),
  ).toEqual(["t2000"]);
});

it("gives y-axis labels the room they take", () => {
  const start = (formatTick?: (value: number) => string): number => {
    const box = draw(<BarChart {...chart} {...(formatTick === undefined ? {} : { formatTick })} />);
    const moved = plotted(box).querySelector("g")?.getAttribute("transform") ?? "";
    return Number(/translate\((\d+)/u.exec(moved)?.[1]);
  };
  const long = "$10,000,000";
  expect(start(() => long)).toBeGreaterThan(long.length * 6);
  expect(start()).toBeLessThan(start(() => long));
  // However long, a label leaves the marks most of the width.
  expect(start(() => long.repeat(9))).toBeLessThan(400 * 0.45);
});

it("writes fewer y-axis labels on a short chart", () => {
  const ticks = (height: number): number =>
    draw(<BarChart {...chart} height={height} />).querySelectorAll("line").length;
  expect(ticks(200)).toBeGreaterThan(3);
  expect(ticks(70)).toBeLessThanOrEqual(3);
});

it("thins names out, cuts long ones, and never lets two touch", () => {
  const names = Array.from(
    { length: 12 },
    (_, index) => `A rather long product name ${String(index)}`,
  );
  const labels = nameLabels({
    names,
    center: (index) => index * 40,
    edges: [-50, 452],
    measure,
  });
  expect(labels.length).toBeGreaterThan(2);
  expect(labels[0]?.text).toEndWith("…");
  for (const [index, { x, text }] of labels.entries()) {
    const half = measure(text) / 2;
    const before = labels[index - 1];
    expect(x - half).toBeGreaterThanOrEqual(
      before === undefined ? -50 : before.x + measure(before.text) / 2,
    );
    expect(x + half).toBeLessThanOrEqual(452);
  }
  expect(fit("Linen Throw", 100, measure)).toBe("Linen Throw");
  expect(fit("Linen Throw", 50, measure)).toBe("Linen…");
});

it("writes a missing name and a missing value as a dash", () => {
  const box = draw(<BarChart {...chart} />);
  expect(box.textContent).not.toContain("null");
  point(plotted(box), "pointermove", "mouse", 399);
  expect(tooltip(box)?.textContent).toBe("–Net revenue$120,000Last year–");
});

it("keeps a tapped row's tooltip until a tap elsewhere", () => {
  const box = draw(<LineChart {...chart} />);
  const svg = plotted(box);
  point(svg, "pointerdown", "touch");
  point(svg, "pointerleave", "touch");
  expect(tooltip(box)?.textContent).toContain("Weekend Hoodie");
  expect(svg.querySelectorAll("circle")).toHaveLength(2);
  point(document.body, "pointerdown", "touch");
  expect(tooltip(box)).toBeNull();
  point(svg, "pointermove", "mouse");
  expect(tooltip(box)).not.toBeNull();
  point(svg, "pointerout", "mouse");
  expect(tooltip(box)).toBeNull();
});

it("gives the chart what the legend leaves, and marks a dashed series with dashes", () => {
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 48 });
  try {
    expect(plotted(draw(<LineChart {...chart} />)).getAttribute("height")).toBe("152");
  } finally {
    if (height !== undefined) {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  }
  const marks = draw(<Legend items={chart.series} />).querySelectorAll("[aria-hidden]");
  expect([...marks].map((mark) => mark.getAttribute("style")?.includes("dashed"))).toEqual([
    false,
    true,
  ]);
});

it("suggests what to do about filters only when they are why nothing shows", () => {
  expect(draw(<EmptyState />).textContent).toContain("Try a longer date range");
  expect(draw(<EmptyState title="Pick a product." />).textContent).toBe("Pick a product.");
});

it("sets a number with a real range input, named and read out as it shows", () => {
  const set: number[] = [];
  const box = draw(
    <Slider
      label="Prices"
      value={5}
      min={-30}
      max={30}
      center={0}
      valueText="+5%"
      onChange={(value) => set.push(value)}
    />,
  );
  const input = box.querySelector("input");
  expect(input?.type).toBe("range");
  expect(input?.labels?.[0]?.textContent).toBe("Prices");
  expect(input?.getAttribute("aria-valuetext")).toBe("+5%");
  expect(box.textContent).toBe("Prices+5%");
  act(() => {
    if (input !== null) {
      // React ignores a value set on the element itself, as a script would.
      Reflect.set(HTMLInputElement.prototype, "value", "6", input);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  expect(set).toEqual([6]);
});

it("takes a CSS variable for the fill behind text, without resolving it", () => {
  expect(textOn("var(--chart-1)")).toContain("from var(--chart-1)");
});
