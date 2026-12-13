// A chart redraws when the charts it shares a scale with report new values, and no other chart
// on the page does.
import type { YAxis } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { describe, expect, it } from "bun:test";
import { SharedScalesProvider, useYDomain } from "./shared-scales.tsx";

type Drawn = (id: string, domain: [number, number] | undefined) => void;

/** A chart that reports its values to its scale, and says each time it draws. */
function Chart(props: {
  id: string;
  axis?: YAxis | undefined;
  max: number;
  drawn: Drawn;
}): ReactNode {
  const { id, axis, max, drawn } = props;
  drawn(id, useYDomain(id, axis === undefined ? undefined : { ...axis, extent: { min: 0, max } }));
  return null;
}

/** A chart whose values grow when the test presses its button. */
function Growing({ id, axis, drawn }: { id: string; axis: YAxis; drawn: Drawn }): ReactNode {
  const [max, setMax] = useState(10);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMax(40);
        }}
      >
        Grow
      </button>
      <Chart id={id} axis={axis} max={max} drawn={drawn} />
    </>
  );
}

describe("shared scales", () => {
  it("drops a chart's values and fixed end when it leaves the scale", () => {
    const domains: Record<string, [number, number] | undefined> = {};
    const drawn: Drawn = (id, domain) => {
      domains[id] = domain;
    };
    const page = (axis?: YAxis) => (
      <SharedScalesProvider>
        <Chart id="small" axis={{ scale: "orders" }} max={10} drawn={drawn} />
        <Chart id="big" axis={axis} max={200} drawn={drawn} />
      </SharedScalesProvider>
    );
    const { rerender } = render(page({ scale: "orders", max: 500 }));
    expect(domains["small"]).toEqual([0, 500]);
    rerender(page({ max: 300 }));
    expect(domains["small"]?.[1]).toBeLessThan(200);
    expect(domains["big"]).toEqual([0, 300]);
    rerender(page({ scale: "orders" }));
    expect(domains["small"]?.[1]).toBeGreaterThanOrEqual(200);
    rerender(page());
    expect(domains["small"]?.[1]).toBeLessThan(200);
    expect(domains["big"]).toBeUndefined();
  });

  it("redraw only the charts in the scale whose values changed", () => {
    const draws: Record<string, number> = {};
    const domains: Record<string, [number, number] | undefined> = {};
    const drawn: Drawn = (id, domain) => {
      draws[id] = (draws[id] ?? 0) + 1;
      domains[id] = domain;
    };
    render(
      <SharedScalesProvider>
        <Growing id="orders-a" axis={{ scale: "orders" }} drawn={drawn} />
        <Chart id="orders-b" axis={{ scale: "orders" }} max={20} drawn={drawn} />
        <Chart id="revenue" axis={{ scale: "revenue" }} max={500} drawn={drawn} />
        <Chart id="alone" max={5} drawn={drawn} />
      </SharedScalesProvider>,
    );
    const before = { ...draws };
    fireEvent.click(screen.getByRole("button", { name: "Grow" }));
    expect(domains["orders-b"]?.[1]).toBeGreaterThanOrEqual(40);
    expect(draws["orders-b"]).toBeGreaterThan(before["orders-b"] ?? 0);
    expect(draws["revenue"]).toBe(before["revenue"]);
    expect(draws["alone"]).toBe(before["alone"]);
  });
});
