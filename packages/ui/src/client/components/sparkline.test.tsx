import { render } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { Sparkline } from "./sparkline.tsx";

/** The lines drawn, as each path's points. */
function lines(container: HTMLElement): Record<string, string | null> {
  return Object.fromEntries(
    [...container.querySelectorAll("path")].map((path) => [
      path.getAttribute("data-line") ?? "",
      path.getAttribute("d"),
    ]),
  );
}

describe("Sparkline", () => {
  it("draws a Home tile without loading the chart renderers", () => {
    const { container } = render(<Sparkline current={[1, 2]} previous={[]} />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(Object.hasOwn(require.cache, require.resolve("@dipper/charts"))).toBe(false);
  });

  it("draws the current days over the days before, on one scale fitted to both", () => {
    const { container } = render(<Sparkline current={[10, 20, 30]} previous={[10, 10, 20]} />);
    // The values run from 10 to 30, with an eighth of that range kept clear above and below.
    expect(lines(container)).toEqual({
      water: "M0,35 L50,20 L100,5 L100,40 L0,40 Z",
      previous: "M0,35 L50,35 L100,20",
      current: "M0,35 L50,20 L100,5",
    });
    // The water under the line comes first, then the days before, so the current line lies on top.
    expect([...container.querySelectorAll("path")].map((p) => p.getAttribute("data-line"))).toEqual(
      ["water", "previous", "current"],
    );
  });

  it("is decoration beside the number, so a screen reader skips it", () => {
    const { container } = render(<Sparkline current={[1, 2]} previous={[]} />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(lines(container)["current"]).toBe("M0,35 L100,5");
  });

  it("breaks the line at a day with no value", () => {
    const { container } = render(<Sparkline current={[10, 20, null, 20, 10]} previous={[]} />);
    expect(lines(container)["current"]).toBe("M0,35 L25,5 M75,5 L100,35");
  });

  it("fills under the current line like water, down to the bottom, with a gap where the line breaks", () => {
    const { container } = render(<Sparkline current={[10, 20, null, 20, 10]} previous={[]} />);
    expect(lines(container)["water"]).toBe(
      "M0,35 L25,5 L25,40 L0,40 Z M75,5 L100,35 L100,40 L75,40 Z",
    );
  });

  it("draws days that never change as a level line across the middle", () => {
    const { container } = render(<Sparkline current={[5, 5, 5]} previous={[]} />);
    expect(lines(container)["current"]).toBe("M0,20 L50,20 L100,20");
  });

  it("draws nothing without two days to join", () => {
    const { container } = render(<Sparkline current={[5, null, null]} previous={[1, 2, 3]} />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
