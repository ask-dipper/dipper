import { render, waitFor } from "@testing-library/react";
import { curveLinear } from "@visx/curve";
import { beforeEach, describe, expect, it } from "bun:test";
import { reduceMotion } from "../components/reduced-motion.ts";
import { sizeCharts } from "../components/sized-observer.ts";
import { FixedDomains, LineChart, Grid, Line, XAxis, type XKind } from "@dipper/charts";

beforeEach(reduceMotion);
beforeEach(sizeCharts);

const margin = { top: 0, right: 0, bottom: 0, left: 0 };

/** The x of each point the chart's line passes through. */
async function pointXs(container: HTMLElement): Promise<number[]> {
  const path = await waitFor(() => {
    const found = container.querySelector("path.visx-linepath");
    expect(found).not.toBeNull();
    return found;
  });
  return (path?.getAttribute("d")?.match(/-?[\d.]+/g) ?? [])
    .map(Number)
    .filter((_, i) => i % 2 === 0);
}

function drawn(xKind: XKind, data: Record<string, unknown>[]) {
  return render(
    <LineChart
      data={data}
      xKind={xKind}
      xDataKey="x"
      xLabelKey="label"
      margin={margin}
      style={{ height: 200 }}
    >
      <Line dataKey="y" curve={curveLinear} />
      <XAxis />
    </LineChart>,
  );
}

describe("a line chart's x", () => {
  it("spaces numbers by their value", async () => {
    const data = [0, 1, 10].map((x) => ({ x, y: x, label: String(x) }));
    const xs = await pointXs(drawn("number", data).container);
    expect(xs[0]).toBe(0);
    expect(xs[2]).toBe(400);
    expect(xs[1]).toBeCloseTo(40);
  });

  it("labels a number x with round numbers across it", async () => {
    const data = [0, 3, 10].map((x) => ({ x, y: x, label: String(x) }));
    const { container } = drawn("number", data);
    await waitFor(() => {
      expect(container.textContent).toContain("10");
    });
    expect(container.textContent).not.toContain("3");
  });

  it("gives each category an equal band, with no date on its rows", async () => {
    const data = ["North", "South", "East"].map((label, i) => ({ label, y: i }));
    const { container } = drawn("category", data);
    const [first = 0, second = 0, third = 0] = await pointXs(container);
    expect(second - first).toBeCloseTo(third - second);
    await waitFor(() => {
      expect(container.textContent).toContain("South");
    });
  });

  it("clips the series but keeps the grid outside it when grouped in a fragment", async () => {
    const data = [0, 3, 10].map((x) => ({ x, y: x }));
    const { container } = render(
      <FixedDomains value={{ left: [0, 5] }}>
        <LineChart data={data} xKind="number" xDataKey="x" margin={margin} style={{ height: 200 }}>
          <>
            <Grid vertical />
            <Line dataKey="y" />
          </>
        </LineChart>
      </FixedDomains>,
    );
    await pointXs(container);
    expect(container.querySelector(".visx-columns")?.closest("g[clip-path]")).toBeNull();
    expect(container.querySelector("path.visx-linepath")?.closest("g[clip-path]")).toBeTruthy();
  });

  it("draws vertical grid lines across a number x, and none between categories", async () => {
    const columns = async (xKind: XKind, data: Record<string, unknown>[]) => {
      const { container, unmount } = render(
        <LineChart data={data} xKind={xKind} xDataKey="x" margin={margin} style={{ height: 200 }}>
          <Grid horizontal={false} vertical numTicksColumns={4} />
          <Line dataKey="y" />
        </LineChart>,
      );
      await pointXs(container);
      const xs = [...container.querySelectorAll(".visx-columns line")].map((line) =>
        Number(line.getAttribute("x1")),
      );
      unmount();
      return xs;
    };
    const numbers = await columns(
      "number",
      [0, 10].map((x) => ({ x, y: x })),
    );
    expect(numbers.length).toBeGreaterThan(1);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(400);
    const categories = ["North", "South"].map((label, y) => ({ label, y }));
    expect(await columns("category", categories)).toEqual([]);
  });
});
