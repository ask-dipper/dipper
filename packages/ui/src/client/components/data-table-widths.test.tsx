import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { DataTable } from "./data-table.tsx";
import type { Cells } from "./table-display.ts";

// happy-dom lays nothing out: give the scroller a size to fill, and each row and header cell one.
beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
  spyOnGetter(HTMLElement.prototype, "offsetHeight").mockReturnValue(40);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width: 200, height: 40 }),
  );
});

const body = {
  name: "reviews.body",
  title: "Reviews Body",
  shortTitle: "Body",
  type: "string" as const,
};
const stars = {
  name: "reviews.stars",
  title: "Reviews Stars",
  shortTitle: "Stars",
  type: "number" as const,
};
const LONG = "Soft, warm, and big enough for two, though it sheds a little in the wash.";

const result = {
  columns: [body, stars],
  current: { dates: null, rows: [{ [body.name]: LONG, [stars.name]: 4 }], truncated: false },
  comparison: null,
  note: null,
};

/** The cell's copy of the text, not the hidden sizing row's. */
function shown(text: string): HTMLElement {
  const found = screen.getAllByText(text).find((element) => !element.closest("[data-sizer]"));
  if (found === undefined) {
    throw new Error(`No row shows ${text}.`);
  }
  return found;
}

const widths = (container: HTMLElement): string[] =>
  [...container.querySelectorAll("col")].map((col) => col.style.width);

const edge = (): HTMLElement => screen.getByRole("separator", { name: "Resize Body" });

describe("a column's own width", () => {
  const cells: Cells = { [body.name]: { width: 240 } };

  it("fixes the column, and wraps its text there", () => {
    const { container } = render(<DataTable result={result} painted={{ cells }} />);
    expect(widths(container)).toEqual(["240px", ""]);
    const text = shown(LONG);
    expect(text.className).toContain("whitespace-normal");
    expect(text.style.maxWidth).toBe("224px");
  });

  it("cuts its text there under wrap: false, with the full value on hover", () => {
    const cut: Cells = { [body.name]: { width: 240, wrap: false } };
    const { container } = render(<DataTable result={result} painted={{ cells: cut }} />);
    const text = shown(LONG);
    expect(text.className).toContain("truncate");
    expect(text.style.maxWidth).toBe("224px");
    expect(text.title).toBe(LONG);
    // The sizing row holds the width, not the column's widest text.
    const sizer = container.querySelector("[data-sizer] td div");
    expect(sizer?.textContent).toBe("");
    expect(sizer instanceof HTMLElement ? sizer.style.width : "").toBe("224px");
  });
});

describe("wrapping", () => {
  it("breaks long text onto more lines by default, and measures each row", () => {
    render(<DataTable result={result} />);
    const text = shown(LONG);
    expect(text.className).toContain("whitespace-normal");
    expect(text.className).not.toContain("truncate");
    expect(text.title).toBe("");
    expect(text.closest("tr")?.getAttribute("data-index")).toBe("0");
  });
});

describe("resizing a column by hand", () => {
  it("follows the pointer, and keeps the width it is let go at", () => {
    const onWidth = vi.fn();
    const { container } = render(<DataTable result={result} onWidth={onWidth} />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 160, pointerId: 1 });
    expect(widths(container)).toEqual(["260px", ""]);
    expect(onWidth).not.toHaveBeenCalled();
    fireEvent.pointerUp(edge(), { clientX: 160, pointerId: 1 });
    expect(onWidth).toHaveBeenCalledWith(body.name, 260);
  });

  it("stops at 48 pixels", () => {
    const { container } = render(<DataTable result={result} />);
    fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 0, pointerId: 1 });
    expect(widths(container)).toEqual(["48px", ""]);
  });

  it("moves 16 pixels for each arrow key, and keeps the width when the key is let go", () => {
    const onWidth = vi.fn();
    const { container } = render(<DataTable result={result} onWidth={onWidth} />);
    fireEvent.keyDown(edge(), { key: "ArrowRight" });
    fireEvent.keyDown(edge(), { key: "ArrowRight" });
    expect(widths(container)).toEqual(["232px", ""]);
    fireEvent.keyUp(edge(), { key: "ArrowRight" });
    expect(onWidth).toHaveBeenCalledExactlyOnceWith(body.name, 232);
  });

  it("removes an edited column's own width on a double-click", () => {
    const onWidth = vi.fn();
    const cells: Cells = { [body.name]: { width: 240 } };
    const { container } = render(
      <DataTable result={result} painted={{ cells }} onWidth={onWidth} />,
    );
    fireEvent.doubleClick(edge());
    expect(onWidth).toHaveBeenCalledWith(body.name, undefined);
    expect(widths(container)).toEqual(["", ""]);
  });

  it("puts the app's width back on a double-click, when nothing is edited", () => {
    const cells: Cells = { [body.name]: { width: 240 } };
    const { container } = render(<DataTable result={result} painted={{ cells }} />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(edge(), { clientX: 200, pointerId: 1 });
    expect(widths(container)).toEqual(["300px", ""]);
    fireEvent.doubleClick(edge());
    expect(widths(container)).toEqual(["240px", ""]);
  });

  it("doesn't sort the column", () => {
    render(<DataTable result={result} />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.click(edge());
    expect(screen.getAllByRole("columnheader")[0]?.getAttribute("aria-sort")).toBeNull();
  });
});
