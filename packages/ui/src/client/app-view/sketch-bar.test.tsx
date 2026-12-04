// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SketchBar, sketchCounts, sketchLabel } from "./sketch-bar.tsx";

const at = { x: 0, y: 0, w: 4, h: 8 };

const SKETCH: App = {
  id: "weekly-sales",
  title: "Weekly sales",
  sketch: true,
  callouts: [
    { id: "goal", text: "For the Monday meeting.", by: "sam@acme.com" },
    { id: "yoy", on: "rev", text: "Compare to last year." },
  ],
  layout: [
    { id: "rev", type: "kpi", at, placeholder: { wants: ["sales.net_revenue"] } },
    { id: "ret", type: "kpi", at: { ...at, x: 4 }, placeholder: { wants: ["returns.rate"] } },
    { id: "idea", type: "line", at: { ...at, x: 8, w: 4, h: 12 }, placeholder: {} },
  ],
};

const REAL = { id: "note", type: "markdown", at: { ...at, y: 8 }, text: "Real." } as const;

/** The sketch with only these placeholders left, beside one real component. */
function promotedTo(...ids: string[]): App {
  const layout = Array.isArray(SKETCH.layout) ? SKETCH.layout : [];
  return { ...SKETCH, layout: [...layout.filter(({ id }) => ids.includes(id)), REAL] };
}

describe("a sketch's label", () => {
  it("drops the Sketch badge once any component is real, and counts the placeholders left", () => {
    expect(sketchLabel(promotedTo("rev"))).toEqual({
      badge: false,
      says: "1 card is still a placeholder.",
    });
    expect(sketchLabel(promotedTo("rev", "ret"))?.says).toBe("2 cards are still placeholders.");
    render(<SketchBar app={promotedTo("rev")} gaps={{}} />);
    expect(screen.queryByText("Sketch")).toBeNull();
    expect(screen.queryByText("No numbers on this page are real.")).toBeNull();
    expect(screen.getByText("1 ready")).toBeTruthy();
  });

  it("says nothing once no placeholder is left, and keeps the page's callouts", () => {
    render(<SketchBar app={promotedTo()} gaps={undefined} />);
    expect(screen.queryByText(/sketch/i)).toBeNull();
    expect(screen.queryByText(/placeholder/)).toBeNull();
    expect(screen.getByRole("list", { name: "Callouts" })).toBeTruthy();
  });

  it("draws nothing once no placeholder and no callout of the page's is left", () => {
    const { container } = render(
      <SketchBar app={{ ...promotedTo(), callouts: [] }} gaps={undefined} />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("a sketch's bar", () => {
  it("wears the Sketch badge, says no number is real, and counts what is ready and what is a gap", () => {
    render(<SketchBar app={SKETCH} gaps={{ ret: ["returns.rate"] }} />);
    expect(screen.getByText("Sketch")).toBeTruthy();
    expect(screen.getByText("No numbers on this page are real.")).toBeTruthy();
    expect(screen.getByText("1 ready")).toBeTruthy();
    expect(screen.getByText("1 needs a metric")).toBeTruthy();
  });

  it("shows the page's own callouts, and leaves those pinned to a component to it", () => {
    render(<SketchBar app={SKETCH} gaps={undefined} />);
    expect(screen.getByRole("list", { name: "Callouts" }).textContent).toBe(
      "For the Monday meeting.sam@acme.com",
    );
    expect(screen.queryByText(/ready/)).toBeNull();
  });

  it("counts a placeholder that wants nothing yet as neither ready nor a gap", () => {
    expect(sketchCounts(SKETCH, {})).toEqual({ ready: 2, gaps: 0 });
  });

  it("offers Promote all while a placeholder is ready, and not to a viewer", () => {
    const promoteAll = vi.fn();
    const { rerender } = render(<SketchBar app={SKETCH} gaps={{}} promoteAll={promoteAll} />);
    fireEvent.click(screen.getByRole("button", { name: "Promote all" }));
    expect(promoteAll).toHaveBeenCalledOnce();
    const gaps = { rev: ["sales.net_revenue"], ret: ["returns.rate"] };
    rerender(<SketchBar app={SKETCH} gaps={gaps} promoteAll={promoteAll} />);
    expect(screen.queryByRole("button", { name: "Promote all" })).toBeNull();
    rerender(<SketchBar app={SKETCH} gaps={{}} />);
    expect(screen.queryByRole("button", { name: "Promote all" })).toBeNull();
  });

  it("is not there on an app that isn't a sketch", () => {
    const { container } = render(<SketchBar app={{ ...SKETCH, sketch: false }} gaps={{}} />);
    expect(container.textContent).toBe("");
  });
});
