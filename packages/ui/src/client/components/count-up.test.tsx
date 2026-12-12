import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { CountUp } from "./count-up.tsx";
import { DrawnProvider } from "./draw-in.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";

const dollars = (value: number): string => `$${Math.round(value).toLocaleString("en-US")}`;

/** The figure that counts, while it does. Readers skip it. */
const counting = (): Element | null => document.querySelector("[aria-hidden]");

const number = <CountUp id="revenue" value={1200} written={dollars} />;

describe("a number's count-up", () => {
  it("counts from zero while a screen reader gets the final value throughout", async () => {
    const { container } = render(number);
    expect(counting()?.textContent).toBe("$0");
    const value = screen.getByText("$1,200");
    expect(value.closest("[aria-hidden]")).toBeNull();
    await eventually(() => {
      expect(counting()).toBeNull();
    });
    expect(container.textContent).toBe("$1,200");
  });

  it.each([
    { target: 1184, format: /^\d+$/ },
    { target: 34.86, format: /^\d+(\.\d{1,2})?$/ },
  ])("counts up to $target without extra decimal places", async ({ target, format }) => {
    const figures = new Set<number>();
    const written = (value: number): string => {
      figures.add(value);
      return String(value);
    };
    const { container } = render(<CountUp value={target} written={written} />);
    await eventually(() => {
      expect(counting()).toBeNull();
    });
    expect(container.textContent).toBe(String(target));
    expect([...figures].some((value) => value > 0 && value < target)).toBe(true);
    expect([...figures].filter((value) => !format.test(String(value)))).toEqual([]);
  });

  it("shows its value at once with reduced motion on", () => {
    reduceMotion();
    render(number);
    expect(counting()).toBeNull();
    expect(screen.getByText("$1,200").closest("[aria-hidden]")).toBeNull();
  });

  it("counts once on a page: not when it comes back, as after its dataset loads again", () => {
    const page = (shown: ReactNode): ReactNode => <DrawnProvider>{shown}</DrawnProvider>;
    const { rerender } = render(page(number));
    expect(counting()).not.toBeNull();
    rerender(page(null));
    rerender(page(number));
    expect(counting()).toBeNull();
  });
});
