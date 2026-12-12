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

  it("keeps its width when switching from wrapping to showing the full text on hover", () => {
    const { container, rerender } = render(<DataTable result={result} painted={{ cells }} />);
    expect(widths(container)).toEqual(["240px", ""]);
    expect(shown(LONG).title).toBe("");
    expect(shown(LONG).style.maxWidth).toBe("224px");

    const cut: Cells = { [body.name]: { width: 240, wrap: false } };
    rerender(<DataTable result={result} painted={{ cells: cut }} />);
    expect(widths(container)).toEqual(["240px", ""]);
    expect(shown(LONG).style.maxWidth).toBe("224px");
    expect(shown(LONG).title).toBe(LONG);
  });
});

describe("resizing a column by hand", () => {
  it("saves a whole-pixel width on release and follows later changes to the app", () => {
    const onWidth = vi.fn();
    const { container, rerender } = render(<DataTable result={result} onWidth={onWidth} />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 160.6, pointerId: 1 });
    expect(widths(container)).toEqual(["261px", ""]);
    expect(onWidth).not.toHaveBeenCalled();
    fireEvent.pointerUp(edge(), { clientX: 160.6, pointerId: 1 });
    expect(onWidth).toHaveBeenCalledExactlyOnceWith(body.name, 261);

    const cells = { [body.name]: { width: 360 } };
    rerender(<DataTable result={result} painted={{ cells }} onWidth={onWidth} />);
    expect(widths(container)).toEqual(["360px", ""]);
  });

  it("keeps a dragged column between 48 and 960 pixels", () => {
    const { container } = render(<DataTable result={result} />);
    fireEvent.pointerDown(edge(), { clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 0, pointerId: 1 });
    expect(widths(container)).toEqual(["48px", ""]);
    fireEvent.pointerMove(edge(), { clientX: 2000, pointerId: 1 });
    expect(widths(container)).toEqual(["960px", ""]);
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
    const cells: Cells = { [body.name]: { width: 240 }, [stars.name]: { width: 120 } };
    const { container } = render(
      <DataTable result={result} painted={{ cells }} onWidth={onWidth} />,
    );
    fireEvent.doubleClick(edge());
    expect(onWidth).toHaveBeenCalledWith(body.name, undefined);
    expect(widths(container)).toEqual(["", "120px"]);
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
