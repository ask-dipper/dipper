// @vitest-environment happy-dom
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { CountUp } from "./count-up.tsx";
import { DrawnProvider } from "./draw-in.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";

const dollars = (value: number): string => `$${Math.round(value).toLocaleString("en-US")}`;

/** The figure that counts, while it does. Readers skip it. */
const counting = (): Element | null => document.querySelector("[aria-hidden]");

const number = <CountUp id="revenue" value={1200} written={dollars} />;

describe("a number's count-up", () => {
  it("counts from zero in the place its value will take, and reads as its value throughout", () => {
    render(number);
    expect(counting()?.textContent).toBe("$0");
    // The value itself holds the number's width and is what a screen reader says.
    const value = screen.getByText("$1,200");
    expect(value.className).toContain("opacity-0");
    expect(value.parentElement?.contains(counting())).toBe(true);
  });

  it("lands on its value, and then only the value is there", async () => {
    render(number);
    await waitFor(() => {
      expect(counting()).toBeNull();
    });
    const value = screen.getByText("$1,200");
    expect(value.className).not.toContain("opacity-0");
    expect(value.parentElement?.textContent).toBe("$1,200");
  });

  it("passes through figures between zero and its value", async () => {
    const seen = new Set<string>();
    const written = (value: number): string => {
      seen.add(dollars(value));
      return dollars(value);
    };
    render(<CountUp id="revenue" value={1200} written={written} />);
    await waitFor(() => {
      expect(counting()).toBeNull();
    });
    const between = [...seen].filter((figure) => figure !== "$0" && figure !== "$1,200");
    expect(between.length).toBeGreaterThan(0);
  });

  it("steps by its value's own precision: whole orders, and cents for an amount with cents", async () => {
    const seen: string[] = [];
    const written = (value: number): string => {
      seen.push(String(value));
      return String(value);
    };
    const { unmount } = render(<CountUp value={1184} written={written} />);
    await waitFor(() => {
      expect(counting()).toBeNull();
    });
    expect(seen.filter((figure) => !/^\d+$/.test(figure))).toEqual([]);
    unmount();
    seen.length = 0;
    render(<CountUp value={34.86} written={written} />);
    await waitFor(() => {
      expect(counting()).toBeNull();
    });
    expect(seen.filter((figure) => !/^\d+(\.\d{1,2})?$/.test(figure))).toEqual([]);
    expect(seen.some((figure) => figure.includes("."))).toBe(true);
  });

  it("shows its value at once with reduced motion on", () => {
    reduceMotion();
    render(number);
    expect(counting()).toBeNull();
    expect(screen.getByText("$1,200").className).not.toContain("opacity-0");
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
