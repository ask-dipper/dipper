import { render } from "@testing-library/react";
import { expect, it, setSystemTime } from "bun:test";
import { REVENUE, TOTALS } from "../../../stories/sample.ts";
import { Kpi } from "./kpi.tsx";
import { KpiSingle } from "./kpi-single.tsx";

it("replaces the reserved caption with an explanation when the comparison has no data", () => {
  const props = { field: REVENUE.name, result: TOTALS };
  const { container, rerender } = render(
    <Kpi {...props} compared={{ label: "target", value: undefined }} />,
  );
  rerender(<Kpi {...props} compared={{ label: "target", value: null }} />);
  expect(container.querySelector("p.text-caption")?.textContent).toBe("No data for target");
  expect(container.querySelector('[data-slot="change"]')?.childElementCount).toBe(0);
});

for (const dates of [false, true]) {
  it(`reserves the comparison caption ${dates ? "after the dates" : "below the chip"}`, () => {
    const tile = (value: number | undefined) => (
      <Kpi
        field={REVENUE.name}
        result={TOTALS}
        dates={dates}
        compared={{ label: "weekly target", value }}
      />
    );
    const { container, rerender } = render(tile(undefined));
    const caption = container.querySelector("p.text-caption");
    const pending = caption?.textContent;
    expect(caption?.querySelector('[aria-hidden="true"]')?.textContent).toContain(
      "vs. weekly target",
    );
    expect(container.querySelector('[data-slot="change"]')?.childElementCount).toBe(0);
    rerender(tile(500));
    expect(container.querySelector("p.text-caption")?.textContent).toBe(pending);
    expect(caption?.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(container.querySelector('[data-slot="change"]')?.childElementCount).toBeGreaterThan(0);
  });
}

it.each([
  ["a change to summer time", "2026-03-08T14:00:00Z", "2026-03-08T01:30:00.000", "7 hours ago"],
  ["a change from it", "2026-11-01T14:00:00Z", "2026-11-01T00:30:00.000", "9 hours ago"],
  ["no change", "2026-07-01T14:00:00Z", "2026-07-01T01:30:00.000", "8 hours ago"],
])("counts the hours that passed across %s", (_, now, cell, ago) => {
  setSystemTime(new Date(now));
  try {
    const column = { name: "at", title: "Latest order", type: "time" } as const;
    const { container } = render(<KpiSingle column={column} cell={cell} ago="America/New_York" />);
    expect(container.querySelector("p.text-caption")?.textContent).toBe(ago);
  } finally {
    setSystemTime();
  }
});
