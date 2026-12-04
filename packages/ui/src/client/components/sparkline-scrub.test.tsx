// @vitest-environment happy-dom
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Sparkline } from "./sparkline.tsx";
import { calloutPlace, nearestSpot } from "./sparkline-scrub.tsx";

const inspect = {
  label: "Net sales",
  points: [
    { date: "Nov 1, 2026", value: "$10" },
    { date: "Nov 2, 2026", value: "–" },
    { date: "Nov 3, 2026", value: "$30" },
  ],
};

/** Draws a scrubbable line 200 pixels wide, starting 100 pixels from the window's left. */
function drawn() {
  const view = render(<Sparkline current={[10, null, 30]} previous={[]} inspect={inspect} />);
  const scrub = view.container.querySelector<HTMLElement>('[data-slot="sparkline-scrub"]');
  if (scrub === null) {
    throw new Error("no scrub area");
  }
  vi.spyOn(scrub, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 200, 40));
  return { ...view, scrub };
}

/** The callout, which sits on the page's body, outside the card the line is in. */
const callout = () => document.body.querySelector<HTMLElement>('[data-slot="sparkline-callout"]');

describe("scrubbing a sparkline", () => {
  it("marks the nearest day with a value and names its date and value under the pointer", () => {
    const { container, scrub } = drawn();
    expect(callout()).toBeNull();
    // A third of the way across is nearest the middle day, which has no value, so the first wins.
    fireEvent.pointerMove(scrub, { clientX: 160, clientY: 70 });
    expect(callout()?.textContent).toBe("Nov 1, 2026Net sales$10");
    // Placed against the window, so no card's clipping or container query moves or cuts it.
    expect(container.contains(callout())).toBe(false);
    const dot = container.querySelector<HTMLElement>('[data-slot="sparkline-dot"]');
    expect(dot?.style.left).toBe("0%");
    expect(dot?.style.top).toBe("87.5%");
    // Below the pointer, so it doesn't cover the day.
    expect(Number.parseFloat(callout()?.style.top ?? "")).toBeGreaterThan(70);

    fireEvent.pointerMove(scrub, { clientX: 290, clientY: 70 });
    expect(callout()?.textContent).toBe("Nov 3, 2026Net sales$30");

    fireEvent.pointerLeave(scrub);
    expect(callout()).toBeNull();
    expect(container.querySelector('[data-slot="sparkline-dot"]')).toBeNull();
  });

  it("stays still without anything to read, as on Home", () => {
    const { container } = render(<Sparkline current={[10, 20, 30]} previous={[]} />);
    expect(container.querySelector('[data-slot="sparkline-scrub"]')).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("class")).toContain("pointer-events-none");
  });
});

describe("nearestSpot", () => {
  it("skips days with no value", () => {
    const spots = [{ x: 0, y: 0 }, null, { x: 1, y: 0 }];
    expect(nearestSpot(spots, 0.45)).toBe(0);
    expect(nearestSpot(spots, 0.55)).toBe(2);
    expect(nearestSpot([null, null], 0.5)).toBeUndefined();
  });
});

describe("calloutPlace", () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 160, height: 60 };

  it("centers the callout under the pointer", () => {
    expect(calloutPlace({ clientX: 500, clientY: 300 }, size, view)).toEqual({
      left: 420,
      top: 312,
    });
  });

  it("keeps it inside the window's left and right edges", () => {
    expect(calloutPlace({ clientX: 10, clientY: 300 }, size, view).left).toBe(8);
    expect(calloutPlace({ clientX: 995, clientY: 300 }, size, view).left).toBe(832);
  });

  it("puts it above the pointer when there is no room below", () => {
    expect(calloutPlace({ clientX: 500, clientY: 780 }, size, view).top).toBe(708);
  });
});
