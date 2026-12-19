import type { DateRangeValue } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import { pickChoice } from "../../../test/client/pick-choice.ts";
import { DateRangeControl } from "./date-range-control.tsx";

// November 18, 2026, a Wednesday, at noon in New York.
beforeAll(() => {
  setSystemTime(new Date("2026-11-18T12:00:00"));
});
afterAll(() => {
  setSystemTime();
});

const LAST_8: DateRangeValue = {
  operator: "in_last",
  count: 8,
  unit: "week",
  completed: true,
  compare: "previous_period",
};

/** The control as a page draws it, with each value it applies. */
function draw(value: DateRangeValue | null = LAST_8, timezone = "America/New_York") {
  const applied: (DateRangeValue | null)[] = [];
  render(
    <DateRangeControl
      label="Order date"
      value={value}
      weekStart="monday"
      timezone={timezone}
      onChange={(next) => {
        applied.push(next);
      }}
    />,
  );
  return applied;
}

const pill = () => screen.getByRole("button", { name: /^Order date:/ });
const open = () => {
  fireEvent.click(pill());
};
const choose = (name: string, value: string) => {
  pickChoice(choice(name), value);
};
const choice = (name: string) => screen.getByRole("combobox", { name });
const button = (name: string) => screen.getByRole("button", { name });

describe("DateRangeControl", () => {
  it("takes today from the client's time zone, as the data does, not the viewer's", () => {
    // Noon in New York is already November 19 in Kiritimati.
    draw({ operator: "in_current", unit: "day" }, "Pacific/Kiritimati");
    expect(pill().textContent).toBe("Order date: Today");
    open();
    expect(screen.getByText("Nov 19, 2026")).toBeDefined();
  });

  it("names the period in the pill, and gives its dates and comparison only while open", () => {
    draw();
    expect(pill().textContent).toBe("Order date: Last 8 completed weeks");
    const dates = "Sep 21 – Nov 15, 2026";
    const closed = () => {
      expect(screen.queryByText(dates, { exact: false })).toBeNull();
      expect(screen.queryByText("vs. previous period", { exact: false })).toBeNull();
      expect(pill().hasAttribute("aria-describedby")).toBe(false);
    };
    closed();
    open();
    expect(screen.getByText(dates)).toBeDefined();
    expect(choice("Compare to").textContent).toBe("Previous period");
    fireEvent.click(button("Cancel"));
    closed();
  });

  it("shows only the rule's name when it gives its dates", () => {
    draw({ operator: "on", date: "2026-11-03" });
    expect(pill().textContent).toBe("Order date: On Nov 3, 2026");
  });

  it("changes nothing on the page until Apply", () => {
    const applied = draw();
    open();
    choose("Rule", "In the next");
    choose("Compare to", "Same period last year");
    expect(applied).toEqual([]);
    fireEvent.click(button("Apply"));
    expect(applied).toEqual([{ ...LAST_8, operator: "in_next", compare: "same_period_last_year" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape closes the rule choices before closing the date editor", async () => {
    draw();
    open();
    fireEvent.keyDown(choice("Rule"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("listbox", { name: "Rule" }), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(choice("Rule"));
    });
    fireEvent.keyDown(choice("Rule"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("restores the old rule on Cancel", () => {
    const applied = draw();
    open();
    choose("Rule", "Is empty");
    fireEvent.click(button("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    expect(choice("Rule").textContent).toBe("In the last");
    expect(applied).toEqual([]);
  });

  it("keeps Apply off, and says what is missing, while the rule is incomplete", () => {
    draw();
    open();
    choose("Rule", "On");
    expect(screen.getByText("Choose a date.")).toBeDefined();
    expect(button("Apply")).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: /November 3rd, 2026/ }));
    expect(screen.getByText("Nov 3, 2026")).toBeDefined();
    expect(button("Apply")).toHaveProperty("disabled", false);
  });

  it("shows each date only in its own month in the range calendar", () => {
    draw({ operator: "between", start: "2026-11-27", end: "2026-11-30" });
    open();
    for (const date of [/November 30th, 2026/, /December 1st, 2026/]) {
      expect(screen.getAllByRole("button", { name: date })).toHaveLength(1);
    }
  });

  it("clears the filter with All dates", () => {
    const applied = draw();
    open();
    choose("Rule", "All dates");
    expect(screen.queryByRole("combobox", { name: "Compare to" })).toBeNull();
    fireEvent.click(button("Apply"));
    expect(applied).toEqual([null]);
  });

  it("picks periods from the grid as removable chips", () => {
    const applied = draw(null);
    open();
    choose("Rule", "Is");
    choose("Unit", "month");
    fireEvent.click(button("Sep 2026"));
    fireEvent.click(button("Oct 2026"));
    fireEvent.click(button("Remove Sep 2026"));
    fireEvent.click(button("Apply"));
    expect(applied).toEqual([{ operator: "is", unit: "month", values: ["2026-10-01"] }]);
  });
});
