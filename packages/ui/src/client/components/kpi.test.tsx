import type { DatasetResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, stubGlobal } from "../../../../../scripts/test/stubs.ts";
import type { Cell } from "../data/format.ts";
import { Kpi } from "./kpi.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";

// These tests read the tile as it stands once its value has counted up (count-up.test.tsx).
beforeEach(reduceMotion);

const revenue = {
  name: "orders.net_revenue",
  title: "Orders Net Revenue",
  type: "number" as const,
  format: "currency",
};
const count = { name: "orders.count", title: "Orders Count", type: "number" as const };

const datesOf = (first: string, last: string) => ({
  match: "in" as const,
  periods: [{ first, last }],
});

const current = {
  dates: datesOf("2026-02-22", "2026-03-14"),
  rows: [{ [revenue.name]: 1200, [count.name]: 3 }],
  truncated: false,
};

/** A result compared with a previous period whose row is `previous`. */
function compared(previous: Record<string, Cell>): DatasetResult {
  return {
    columns: [revenue, count],
    current,
    comparison: {
      compare: "previous_period",
      dates: datesOf("2026-02-01", "2026-02-21"),
      rows: [previous],
      truncated: false,
    },
    note: null,
  };
}

const lines = (): (string | null)[] =>
  screen.getAllByRole("paragraph").map((line) => line.textContent);

/** The change pill, which names the change, whether it is good, and the previous value. */
const pill = (): string | null => screen.getByRole("img").getAttribute("aria-label");

const PREVIOUS = "Previous period: $1,000 · Feb 1 – 21, 2026";

describe("Kpi", () => {
  it("shows the value, the change in a pill, and the comparison's name", () => {
    render(<Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} />);
    expect(lines()).toEqual(["$1,200", "vs. previous period"]);
    expect(screen.getByRole("img").textContent).toBe("20%");
    expect(pill()).toBe(`Up 20%. ${PREVIOUS}`);
  });

  it("writes the value and the previous value in the format the component sets", () => {
    const format = { compact: true, decimals: 1 };
    render(
      <Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} format={format} />,
    );
    expect(lines()).toEqual(["$1.2K", "vs. previous period"]);
    expect(pill()).toBe("Up 20%. Previous period: $1.0K · Feb 1 – 21, 2026");
  });

  it("auto-compacts values in the millions and above unless compact is explicitly false", () => {
    const million = {
      ...compared({ [revenue.name]: 16_780 }),
      current: { ...current, rows: [{ [revenue.name]: 2_290_226 }] },
    };
    const { rerender } = render(<Kpi field={revenue.name} result={million} large />);
    expect(lines()).toEqual(["$2.3M", "vs. previous period"]);
    expect(screen.getByText("$2.3M").closest("p")?.getAttribute("title")).toBe("$2,290,226");

    const billion = {
      ...compared({ [revenue.name]: 987_654_321 }),
      current: { ...current, rows: [{ [revenue.name]: 1_328_400_250.75 }] },
    };
    rerender(<Kpi field={revenue.name} result={billion} />);
    expect(lines()).toEqual(["$1.3B", "vs. previous period"]);
    expect(screen.getByText("$1.3B").closest("p")?.getAttribute("title")).toBe("$1,328,400,251");

    // Explicit compact: false keeps the full number.
    rerender(<Kpi field={revenue.name} result={million} format={{ compact: false }} large />);
    expect(lines()).toEqual(["$2,290,226", "vs. previous period"]);
    expect(screen.getByText("$2,290,226").closest("p")?.getAttribute("title")).toBeNull();
  });

  it("scales down the display font size so a wide number never overflows its container", () => {
    const wide = {
      ...compared({ [revenue.name]: 800_000 }),
      current: { ...current, rows: [{ [revenue.name]: 999_999 }] },
    };
    // Simulate a narrow 160px card barrier where each character is 0.65 * fontSize wide.
    const availableWidth = 160;
    spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(availableWidth);
    spyOnGetter(HTMLElement.prototype, "scrollWidth").mockImplementation(function (
      this: HTMLElement,
    ) {
      const p = this.closest("p");
      const raw = p?.style.fontSize ?? "";
      const fontSize = raw === "" ? 40 : Number.parseFloat(raw);
      return Math.ceil(this.textContent.length * fontSize * 0.65);
    });

    render(<Kpi field={revenue.name} result={wide} large />);
    const valueParagraph = screen.getByText("$999,999").closest("p");
    if (valueParagraph === null) {
      throw new Error("Expected KPI value paragraph.");
    }
    const fittedSize = Number.parseFloat(valueParagraph.style.fontSize);
    expect(fittedSize).toBeGreaterThanOrEqual(12);
    expect(fittedSize).toBeLessThan(40);
    // The scaled value must fit inside the barrier without overflowing.
    const inner = valueParagraph.firstElementChild;
    expect(inner instanceof HTMLElement ? inner.scrollWidth : Infinity).toBeLessThanOrEqual(
      availableWidth,
    );
  });

  it("re-fits when the card barrier resizes narrower or wider", () => {
    const million = {
      ...compared({ [revenue.name]: 16_780 }),
      current: { ...current, rows: [{ [revenue.name]: 2_290_226 }] },
    };
    let availableWidth = 140;
    let triggerResize: (() => void) | undefined;
    class FakeResizeObserver {
      readonly #callback: () => void;
      constructor(callback: () => void) {
        this.#callback = callback;
      }
      observe(): void {
        triggerResize = this.#callback;
      }
      disconnect(): void {
        triggerResize = undefined;
      }
    }
    stubGlobal("ResizeObserver", FakeResizeObserver);
    spyOnGetter(HTMLElement.prototype, "clientWidth").mockImplementation(() => availableWidth);
    spyOnGetter(HTMLElement.prototype, "scrollWidth").mockImplementation(function (
      this: HTMLElement,
    ) {
      const p = this.closest("p");
      const raw = p?.style.fontSize ?? "";
      const fontSize = raw === "" ? 40 : Number.parseFloat(raw);
      return Math.ceil(this.textContent.length * fontSize * 0.65);
    });

    // Even with compact: false, a 10-character value shrinks to fit a narrow 140px barrier.
    render(<Kpi field={revenue.name} result={million} format={{ compact: false }} large />);
    const valueParagraph = screen.getByText("$2,290,226").closest("p");
    if (valueParagraph === null) {
      throw new Error("Expected KPI value paragraph.");
    }
    const inner = valueParagraph.firstElementChild;
    expect(Number.parseFloat(valueParagraph.style.fontSize)).toBeLessThan(40);
    expect(inner instanceof HTMLElement ? inner.scrollWidth : Infinity).toBeLessThanOrEqual(
      availableWidth,
    );

    // Widening the card lets the figure return to its full unscaled display size.
    availableWidth = 400;
    triggerResize?.();
    expect(valueParagraph.style.fontSize).toBe("");
  });

  it("calls a change good or bad by the measure's direction, not by up or down", () => {
    const { rerender } = render(
      <Kpi field={revenue.name} result={withBetter("higher", { [revenue.name]: 1000 })} />,
    );
    expect(pill()).toBe(`Up 20%, good. ${PREVIOUS}`);
    rerender(<Kpi field={revenue.name} result={withBetter("lower", { [revenue.name]: 1000 })} />);
    expect(pill()).toBe(`Up 20%, bad. ${PREVIOUS}`);
    rerender(<Kpi field={revenue.name} result={withBetter("lower", { [revenue.name]: 1500 })} />);
    expect(pill()).toBe("Down 20%, good. Previous period: $1,500 · Feb 1 – 21, 2026");
  });

  it("takes the direction the component sets, as for a derived dataset's column", () => {
    const up = compared({ [revenue.name]: 1000 });
    const { rerender } = render(<Kpi field={revenue.name} result={up} better="lower" />);
    expect(pill()).toBe(`Up 20%, bad. ${PREVIOUS}`);
    rerender(<Kpi field={revenue.name} result={up} better="higher" />);
    expect(pill()).toBe(`Up 20%, good. ${PREVIOUS}`);
  });

  it("puts the component's direction over the model's", () => {
    const result = withBetter("higher", { [revenue.name]: 1000 });
    render(<Kpi field={revenue.name} result={result} better="lower" />);
    expect(pill()).toBe(`Up 20%, bad. ${PREVIOUS}`);
  });

  it("shows a percent's change in points", () => {
    const rate = {
      name: "orders.return_rate",
      title: "Return rate",
      type: "number" as const,
      format: "percent",
    };
    const result: DatasetResult = {
      ...compared({ [rate.name]: 0.047 }),
      columns: [rate],
      current: { ...current, rows: [{ [rate.name]: 0.041 }] },
    };
    render(<Kpi field={rate.name} result={result} />);
    expect(screen.getByRole("img").textContent).toBe("0.6 pts");
  });

  it("shows a change in points where the component's format makes the number a percent", () => {
    const share = { name: "share", title: "share", type: "number" as const };
    const result: DatasetResult = {
      ...compared({ share: 0.371 }),
      columns: [share],
      current: { ...current, rows: [{ share: 0.352 }] },
    };
    render(<Kpi field="share" result={result} format={{ style: "percent", decimals: 1 }} />);
    expect(screen.getByRole("img").textContent).toBe("1.9 pts");
  });

  it("shows the previous value in the line when there is no pill", () => {
    const { rerender } = render(<Kpi field={count.name} result={compared({ [count.name]: 0 })} />);
    expect(lines()).toEqual(["3", "vs. 0 previous period"]);
    expect(screen.queryByRole("img")).toBeNull();
    rerender(<Kpi field={revenue.name} result={compared({ [revenue.name]: null })} />);
    expect(lines()).toEqual(["$1,200", "No data for the previous period"]);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("keeps the pill on its own row beneath the value, and keeps the row when there is no pill", () => {
    const row = (): Element | null => document.querySelector('[data-slot="change"]');
    const { rerender } = render(
      <Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} />,
    );
    expect(row()?.contains(screen.getByRole("img"))).toBe(true);
    expect(row()?.previousElementSibling?.textContent).toBe("$1,200");
    rerender(<Kpi field={count.name} result={compared({ [count.name]: 0 })} />);
    expect(row()?.childElementCount).toBe(0);
    rerender(<Kpi field={count.name} result={{ ...compared({}), comparison: null }} />);
    expect(row()).toBeNull();
  });

  it("calls a change too small to show neither good nor bad", () => {
    render(<Kpi field={revenue.name} result={withBetter("higher", { [revenue.name]: 1199.9 })} />);
    expect(screen.getByRole("img").textContent).toBe("0%");
    expect(pill()).toMatch(/^No change\. /);
  });

  it("shows the previous value on a tap, since a touch screen can't hover", async () => {
    render(<Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} />);
    fireEvent.pointerUp(screen.getByRole("img"), { pointerType: "touch" });
    expect(await screen.findByText(PREVIOUS)).not.toBeNull();
  });

  it("leaves its dates out, and says why there is no comparison", () => {
    const note = "The dates have no previous period.";
    const result = { ...compared({}), comparison: null, note };
    const { rerender } = render(<Kpi field={revenue.name} result={result} />);
    expect(lines()).toEqual(["$1,200", note]);
    rerender(<Kpi field={revenue.name} result={{ ...result, note: null }} />);
    expect(lines()).toEqual(["$1,200"]);
  });

  it("shows its dates when the component asks for them", () => {
    const note = "The dates have no previous period.";
    const result = { ...compared({}), comparison: null, note };
    const { rerender } = render(<Kpi field={revenue.name} result={result} dates />);
    expect(lines()).toEqual(["$1,200", `Feb 22 – Mar 14, 2026 · ${note}`]);
    rerender(<Kpi field={revenue.name} result={{ ...result, note: null }} dates />);
    expect(lines()).toEqual(["$1,200", "Feb 22 – Mar 14, 2026"]);
    rerender(<Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} dates />);
    expect(lines()).toEqual(["$1,200", "Feb 22 – Mar 14, 2026 · vs. previous period"]);
  });

  it("leaves the comparison's name to the page's date filter when told to", () => {
    const row = (): Element | null => document.querySelector('[data-slot="change"]');
    const { rerender } = render(
      <Kpi field={revenue.name} result={compared({ [revenue.name]: 1000 })} compareNamed={false} />,
    );
    expect(lines()).toEqual(["$1,200"]);
    expect(row()?.contains(screen.getByRole("img"))).toBe(true);
    expect(pill()).toBe(`Up 20%. ${PREVIOUS}`);
    rerender(
      <Kpi field={count.name} result={compared({ [count.name]: 0 })} compareNamed={false} />,
    );
    expect(lines()).toEqual(["3", "vs. 0 previous period"]);
    const note = "The dates have no previous period.";
    const result = { ...compared({}), comparison: null, note };
    rerender(<Kpi field={revenue.name} result={result} compareNamed={false} />);
    expect(lines()).toEqual(["$1,200", note]);
  });

  it("shows no dates when they aren't known, as for a query's result", () => {
    const result = { ...compared({}), comparison: null };
    render(<Kpi field={revenue.name} result={result} periodUnknown />);
    expect(lines()).toEqual(["$1,200"]);
  });

  describe("with a value that isn't a number", () => {
    const single = (column: DatasetResult["columns"][number], value: Cell): DatasetResult => ({
      ...compared({ [column.name]: value }),
      columns: [column],
      current: { ...current, rows: [{ [column.name]: value }] },
    });
    const at = { name: "latest_order_at", title: "Latest order", type: "time" as const };

    it("shows a date and time with its clock, and no change", () => {
      render(<Kpi field={at.name} result={single(at, "2026-11-22T10:29:50.000")} />);
      expect(lines()).toEqual(["Nov 22, 2026, 10:29 AM"]);
      expect(screen.queryByRole("img")).toBeNull();
    });

    it("shows a day alone as the day", () => {
      render(<Kpi field={at.name} result={single(at, "2026-11-22T00:00:00.000")} />);
      expect(lines()).toEqual(["Nov 22, 2026"]);
    });

    it("shows text as it is, and a dash where the row has none", () => {
      const name = { name: "customers.name", title: "Name", type: "string" as const };
      const { rerender } = render(<Kpi field={name.name} result={single(name, "Ada Lovelace")} />);
      expect(lines()).toEqual(["Ada Lovelace"]);
      rerender(<Kpi field={name.name} result={single(name, null)} />);
      expect(lines()).toEqual(["–"]);
    });

    it("says how long ago a time was when asked, on the client's clock", () => {
      vi.useFakeTimers({ now: new Date("2026-11-22T18:41:50Z") });
      render(
        <Kpi
          field={at.name}
          result={single(at, "2026-11-22T10:29:50.000")}
          ago="America/Los_Angeles"
        />,
      );
      expect(lines()).toEqual(["Nov 22, 2026, 10:29 AM", "12 minutes ago"]);
      vi.useRealTimers();
    });
  });

  describe("with a value the component names to compare with", () => {
    const plain = { ...compared({}), comparison: null, note: "No comparison" };

    it("shows the change against it and always names it", () => {
      render(
        <Kpi
          field={revenue.name}
          result={plain}
          compareNamed={false}
          compared={{ label: "usual by this hour", value: 1000 }}
        />,
      );
      expect(lines()).toEqual(["$1,200", "vs. usual by this hour"]);
      expect(screen.getByRole("img").textContent).toBe("20%");
      expect(pill()).toBe("Up 20%. Usual by this hour: $1,000");
    });

    it("puts it over the comparison period", () => {
      render(
        <Kpi
          field={revenue.name}
          result={compared({ [revenue.name]: 600 })}
          compared={{ label: "budget", value: 1500 }}
        />,
      );
      expect(lines()).toEqual(["$1,200", "vs. budget"]);
      expect(pill()).toBe("Down 20%. Budget: $1,500");
    });

    it("writes the value in the line when there is no change to show", () => {
      const { rerender } = render(
        <Kpi field={revenue.name} result={plain} compared={{ label: "budget", value: 0 }} />,
      );
      expect(lines()).toEqual(["$1,200", "vs. $0.00 budget"]);
      expect(screen.queryByRole("img")).toBeNull();
      rerender(
        <Kpi field={revenue.name} result={plain} compared={{ label: "budget", value: null }} />,
      );
      expect(lines()).toEqual(["$1,200", "No data for budget"]);
    });

    it("shows the number alone, over an empty row, until the value is known", () => {
      render(
        <Kpi
          field={revenue.name}
          result={plain}
          compared={{ label: "budget", value: undefined }}
        />,
      );
      expect(lines()).toEqual(["$1,200"]);
      expect(document.querySelector('[data-slot="change"]')?.childElementCount).toBe(0);
    });
  });
});

/** compared(), with revenue marked better when higher or lower. */
function withBetter(better: "higher" | "lower", previous: Record<string, Cell>): DatasetResult {
  return { ...compared(previous), columns: [{ ...revenue, better }, count] };
}
