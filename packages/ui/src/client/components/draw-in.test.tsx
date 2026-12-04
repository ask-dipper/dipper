// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { DrawnProvider, DrawnScope, REVEAL_MS, useDrawIn } from "./draw-in.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";

function Chart({ id }: { id?: string }): ReactNode {
  return <p>{useDrawIn(id)}</p>;
}

/** What each chart on the page says its draw-in takes. */
const shown = (): number[] => screen.getAllByRole("paragraph").map((p) => Number(p.textContent));

describe("a chart's draw-in", () => {
  it("plays the first time the chart shows on a page, and not when it shows again", () => {
    const page = (chart: ReactNode): ReactNode => <DrawnProvider>{chart}</DrawnProvider>;
    const { rerender } = render(page(<Chart id="by_week" />));
    expect(shown()).toEqual([REVEAL_MS]);
    // The chart goes while its dataset loads again, as after a new date range, and comes back.
    rerender(page(null));
    rerender(page(<Chart id="by_week" />));
    expect(shown()).toEqual([0]);
  });

  it("holds its answer while the chart stays, so a draw-in under way finishes", () => {
    const page = (): ReactNode => (
      <DrawnProvider>
        <Chart id="by_week" />
      </DrawnProvider>
    );
    const { rerender } = render(page());
    rerender(page());
    expect(shown()).toEqual([REVEAL_MS]);
  });

  it("plays for each chart, and for the same name in another answer", () => {
    render(
      <DrawnProvider>
        <Chart id="by_week" />
        <Chart id="by_channel" />
        <DrawnScope id="call-1">
          <Chart id="answer" />
        </DrawnScope>
        <DrawnScope id="call-2">
          <Chart id="answer" />
        </DrawnScope>
      </DrawnProvider>,
    );
    expect(shown()).toEqual([REVEAL_MS, REVEAL_MS, REVEAL_MS, REVEAL_MS]);
  });

  it("plays again on another visit to the page", () => {
    const { unmount } = render(
      <DrawnProvider>
        <Chart id="by_week" />
      </DrawnProvider>,
    );
    unmount();
    render(
      <DrawnProvider>
        <Chart id="by_week" />
      </DrawnProvider>,
    );
    expect(shown()).toEqual([REVEAL_MS]);
  });

  it("plays on every showing where nothing remembers it", () => {
    const { rerender } = render(<Chart id="by_week" />);
    rerender(<></>);
    rerender(<Chart id="by_week" />);
    expect(shown()).toEqual([REVEAL_MS]);
  });

  it("never plays with reduced motion on", () => {
    reduceMotion();
    render(
      <DrawnProvider>
        <Chart id="by_week" />
        <Chart />
      </DrawnProvider>,
    );
    expect(shown()).toEqual([0, 0]);
  });
});
