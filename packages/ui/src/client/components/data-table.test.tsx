import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import type { Highlight } from "@dipper/core/browser";
import { DataTable } from "./data-table.tsx";

// happy-dom lays nothing out, so give the scroller a size for the virtualizer to fill, and each
// row the height it measures when text may wrap.
beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
  spyOnGetter(HTMLElement.prototype, "offsetHeight").mockReturnValue(37);
});

const channel = {
  name: "orders.channel",
  title: "Orders Channel",
  shortTitle: "Channel",
  type: "string" as const,
};
const revenue = {
  name: "orders.net_revenue",
  title: "Orders Net Revenue",
  shortTitle: "Net Revenue",
  type: "number" as const,
  format: "currency",
};

function resultOf(rows: Record<string, string | number>[]) {
  return {
    columns: [channel, revenue],
    current: { dates: null, rows, truncated: false },
    comparison: null,
    note: null,
  };
}

const bodyRows = (): HTMLElement[] => screen.getAllByRole("row").slice(1);

/** The element showing this text in a row, not the hidden sizing row's copy of it. */
function shown(text: string): HTMLElement {
  const found = screen.getAllByText(text).find((element) => !element.closest("[data-sizer]"));
  if (found === undefined) {
    throw new Error(`No row shows ${text}.`);
  }
  return found;
}

describe("DataTable", () => {
  it("visits a distant row only for column sizing until a sort needs it", () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({ [revenue.name]: index }));
    const last = vi.fn(() => ({ [revenue.name]: 999 }));
    Object.defineProperty(rows, 499, { get: last });
    render(<DataTable result={resultOf(rows)} columns={[revenue.name]} />);
    expect(last).toHaveBeenCalledOnce();
    const sort = screen.getByRole("button", { name: "Net Revenue" });
    fireEvent.click(sort);
    expect(bodyRows()[0]?.textContent).toBe("$999");
    fireEvent.click(sort);
    expect(bodyRows()[0]?.textContent).toBe("$0.00");
    fireEvent.click(sort);
    expect(screen.getByRole("columnheader").getAttribute("aria-sort")).toBeNull();
    expect(bodyRows()[0]?.textContent).toBe("$0.00");
  });

  it("keeps both sort keys when a filter replaces the rows and restores the new order on reset", () => {
    const row = (name: string, amount: number) => ({
      [channel.name]: name,
      [revenue.name]: amount,
    });
    const filler = Array.from({ length: 12 }, () => row("Store 20", 50));
    const first = resultOf([...filler, row("Store 2", 1), row("Store 2", 7)]);
    const { rerender } = render(<DataTable result={first} />);
    const store = screen.getByRole("button", { name: "Channel" });
    const amount = screen.getByRole("button", { name: "Net Revenue" });
    fireEvent.click(store);
    expect(bodyRows()[0]?.textContent).toBe("Store 2$1.00");
    fireEvent.click(amount, { shiftKey: true });
    expect(bodyRows()[0]?.textContent).toBe("Store 2$7.00");
    rerender(<DataTable result={resultOf([...filler, row("Store 3", 2), row("Store 3", 8)])} />);
    expect(bodyRows()[0]?.textContent).toBe("Store 3$8.00");
    fireEvent.click(amount);
    fireEvent.click(amount);
    expect(screen.getAllByRole("columnheader").every((h) => !h.hasAttribute("aria-sort"))).toBe(
      true,
    );
    expect(bodyRows()[0]?.textContent).toBe("Store 20$50.00");
  });

  it("reads only newly visible values while scrolling, including with arithmetic totals", () => {
    const value = vi.fn((index: number) => index);
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      [channel.name]: `c${String(index)}`,
      get [revenue.name]() {
        return value(index);
      },
    }));
    const result = resultOf(rows);
    const totals = { [revenue.name]: "sum" } as const;
    const { rerender } = render(<DataTable result={result} totals={totals} />);
    const scroller = screen.getByRole("table").parentElement;
    if (scroller === null) {
      throw new Error("Missing table scroller.");
    }
    expect(shown("c15")).toBeTruthy();
    value.mockClear();
    scroller.scrollTop = 15 * 37;
    fireEvent.scroll(scroller);
    expect(shown("c35")).toBeTruthy();
    expect(value).toHaveBeenCalledWith(35);
    expect(value).not.toHaveBeenCalledWith(500);
    expect(value).not.toHaveBeenCalledWith(15);
    expect(shown("$499,500")).toBeTruthy();
    rerender(<DataTable result={result} totals={totals} formats={{ format: { decimals: 1 } }} />);
    expect(shown("$35.0")).toBeTruthy();
    expect(shown("$499,500.0")).toBeTruthy();
  });

  it("labels columns with Cube's short titles, formats numbers, and sorts on a click", () => {
    const rows = [
      { [channel.name]: "online", [revenue.name]: 10 },
      { [channel.name]: "wholesale", [revenue.name]: 1234.5 },
    ];
    render(<DataTable result={resultOf(rows)} columns={[revenue.name, channel.name]} />);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Net Revenue",
      "Channel",
    ]);
    expect(bodyRows()[1]?.textContent).toBe("$1,235wholesale");
    // Numbers sort largest first, then smallest first.
    fireEvent.click(screen.getByRole("button", { name: "Net Revenue" }));
    expect(bodyRows()[0]?.textContent).toBe("$1,235wholesale");
    expect(screen.getAllByRole("columnheader")[0]?.getAttribute("aria-sort")).toBe("descending");
    fireEvent.click(screen.getByRole("button", { name: "Net Revenue" }));
    expect(bodyRows()[0]?.textContent).toBe("$10.00online");
  });

  it("writes numbers in the formats the component sets, and still sorts by value", () => {
    const rows = [
      { [channel.name]: "online", [revenue.name]: 999.6 },
      { [channel.name]: "wholesale", [revenue.name]: 1_234_500 },
    ];
    const formats = { format: { decimals: 0 }, formats: { [revenue.name]: { compact: true } } };
    render(<DataTable result={resultOf(rows)} formats={formats} />);
    expect(bodyRows().map((row) => row.textContent)).toEqual(["online$1K", "wholesale$1M"]);
    fireEvent.click(screen.getByRole("button", { name: "Net Revenue" }));
    expect(bodyRows()[0]?.textContent).toBe("wholesale$1M");
  });

  describe("totals", () => {
    const rows = [
      { [channel.name]: "online", [revenue.name]: 10 },
      { [channel.name]: "wholesale", [revenue.name]: 30 },
    ];
    const totalsRow = (): HTMLElement | undefined => screen.getAllByRole("row").at(-1);

    it("adds Cube's totals as a last row that sorting leaves in place", () => {
      const result = { ...resultOf(rows), totals: { [revenue.name]: 45 } };
      render(<DataTable result={result} totals={true} />);
      expect(totalsRow()?.textContent).toBe("Total$45.00");
      expect(totalsRow()?.closest("tfoot")).toBeTruthy();
      expect(screen.getByTitle("Net Revenue over all rows").textContent).toBe("$45.00");
      fireEvent.click(screen.getByRole("button", { name: "Net Revenue" }));
      expect(totalsRow()?.textContent).toBe("Total$45.00");
    });

    it("says the totals cover all rows when the table has only some", () => {
      const result = { ...resultOf(rows), totals: { [revenue.name]: 45 } };
      render(<DataTable result={result} totals={true} partial />);
      expect(totalsRow()?.textContent).toBe("Total, all rows$45.00");
    });

    it("works a named column out from the rows, and says it is an average", () => {
      render(<DataTable result={resultOf(rows)} totals={{ [revenue.name]: "average" }} />);
      expect(totalsRow()?.textContent).toBe("Totalavg$20.00");
    });

    it("has no totals row unless the table sets one", () => {
      render(<DataTable result={resultOf(rows)} />);
      expect(document.querySelector("tfoot")).toBeNull();
    });
  });

  describe("bars and heatmaps", () => {
    const rows = [
      { [channel.name]: "online", [revenue.name]: 10 },
      { [channel.name]: "wholesale", [revenue.name]: 40 },
    ];
    const cellOf = (text: string): HTMLElement | null => shown(text).closest("td");

    const barIn = (text: string): HTMLElement => {
      const bar = cellOf(text)?.querySelector<HTMLElement>("[data-bar]");
      if (bar === null || bar === undefined) {
        throw new Error(`Expected bar in cell "${text}".`);
      }
      return bar;
    };

    it("draws a ribbon bar under positive and negative numbers anchored to zero", () => {
      const mixed = [
        { [channel.name]: "online", [revenue.name]: -10 },
        { [channel.name]: "retail", [revenue.name]: 0 },
        { [channel.name]: "wholesale", [revenue.name]: 30 },
      ];
      render(
        <DataTable
          result={resultOf(mixed)}
          painted={{ cells: { [revenue.name]: { show: "bar" } } }}
        />,
      );
      const negBar = barIn("-$10.00");
      const posBar = barIn("$30.00");
      expect([
        negBar.dataset["bar"],
        negBar.style.right,
        negBar.style.width,
        negBar.style.minWidth,
      ]).toEqual(["bad", "75%", "25%", "2px"]);
      expect([posBar.dataset["bar"], posBar.style.left, posBar.style.width]).toEqual([
        "series",
        "25%",
        "75%",
      ]);
      expect(cellOf("online")?.querySelector("[data-bar]")).toBeNull();
    });

    it("keeps the zero axis on exact zero without drawing a filled bar", () => {
      const mixed = [
        { [channel.name]: "online", [revenue.name]: -10 },
        { [channel.name]: "retail", [revenue.name]: 0 },
        { [channel.name]: "wholesale", [revenue.name]: 30 },
      ];
      render(
        <DataTable
          result={resultOf(mixed)}
          painted={{ cells: { [revenue.name]: { show: "bar" } } }}
        />,
      );
      const zeroCell = cellOf("$0.00");
      expect(zeroCell?.querySelector("[data-bar]")).toBeNull();
      expect(zeroCell?.querySelector<HTMLElement>("[data-bar-zero]")?.style.left).toBe("25%");
    });

    it("keeps an all-negative column's zero hairline inside the right edge", () => {
      const allNegative = [
        { [channel.name]: "online", [revenue.name]: -40 },
        { [channel.name]: "wholesale", [revenue.name]: -10 },
      ];
      render(
        <DataTable
          result={resultOf(allNegative)}
          painted={{ cells: { [revenue.name]: { show: "bar" } } }}
        />,
      );
      const zeroLine = cellOf("-$10.00")?.querySelector<HTMLElement>("[data-bar-zero]");
      expect(zeroLine?.style.right).toBe("0px");
      expect(zeroLine?.style.left).toBe("");
    });

    it("colors the rows that meet a highlight's condition", () => {
      const highlight: Highlight = [
        { when: { field: revenue.name, op: "gt", value: 20 }, color: "good" },
      ];
      render(<DataTable result={resultOf(rows)} painted={{ highlight }} />);
      expect(cellOf("wholesale")?.dataset["shade"]).toBe("var(--theme-good-bg)");
      expect(cellOf("online")?.dataset["shade"]).toBeUndefined();
    });

    it("shades a heatmap's cells by their values, and leaves the totals row plain", () => {
      const result = { ...resultOf(rows), totals: { [revenue.name]: 50 } };
      const cells = { [revenue.name]: { heat: "sequential" } } as const;
      render(<DataTable result={result} painted={{ cells }} totals={true} />);
      expect(cellOf("$40.00")?.dataset["shade"]).toContain("--chart-1");
      expect(cellOf("$10.00")?.dataset["shade"]).toBeUndefined();
      expect(cellOf("$50.00")?.dataset["shade"]).toBeUndefined();
    });
  });

  describe("images and links", () => {
    const image = { name: "products.image_url", title: "Image", type: "string" as const };
    const page = { name: "products.page_url", title: "Page", type: "string" as const };
    const rows = [
      {
        [channel.name]: "Quilt",
        [image.name]: "https://cdn.example.com/quilt.jpg",
        [page.name]: "https://example.com/quilt",
      },
      { [channel.name]: "Throw", [image.name]: "javascript:alert(1)", [page.name]: "ftp://x/y" },
      { [channel.name]: "Pillow", [image.name]: null, [page.name]: null },
    ];
    const result = {
      columns: [image, channel, page],
      current: { dates: null, rows, truncated: false },
      comparison: null,
      note: null,
    };
    const painted = {
      cells: {
        [image.name]: { show: "image" },
        [channel.name]: { show: "link", href: page.name },
      },
    } as const;

    it("draws an https address as a picture that sends no referring page", () => {
      render(<DataTable result={result} columns={[image.name, channel.name]} painted={painted} />);
      const pictures = document.querySelectorAll("img");
      expect(pictures).toHaveLength(1);
      expect(pictures[0]?.getAttribute("src")).toBe("https://cdn.example.com/quilt.jpg");
      expect(pictures[0]?.getAttribute("referrerpolicy")).toBe("no-referrer");
      // Any other address, and an empty cell, stay blank.
      expect(bodyRows().map((row) => row.textContent)).toEqual(["Quilt", "Throw", "Pillow"]);
      expect(bodyRows()[0]?.style.height).toBe("57px");
    });

    it("leaves the cell blank when the picture fails to load", () => {
      render(<DataTable result={result} columns={[image.name]} painted={painted} />);
      const picture = document.querySelector("img");
      expect(picture).toBeTruthy();
      fireEvent.error(picture ?? document.body);
      expect(document.querySelector("img")).toBeNull();
    });

    it("links a cell's text to the address in its href column, in a new tab", () => {
      render(<DataTable result={result} columns={[channel.name]} painted={painted} />);
      const link = screen.getByRole("link", { name: "Quilt" });
      expect(link.getAttribute("href")).toBe("https://example.com/quilt");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      // Only http and https addresses become links.
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(shown("Throw").closest("a")).toBeNull();
    });
  });

  describe("column widths", () => {
    const sizer = (): string[] =>
      [...document.querySelectorAll("[data-sizer] td")].map((cell) => cell.textContent);

    it("sizes columns across 50,000 rows while drawing only the rows in view", () => {
      const rows = Array.from({ length: 50_000 }, (_, i) => ({
        [channel.name]: i === 40_000 ? "the longest channel of all" : `c${String(i)}`,
        [revenue.name]: i === 30_000 ? 9_876_543.21 : i,
      }));
      render(<DataTable result={resultOf(rows)} />);
      expect(bodyRows().length).toBeLessThan(60);
      expect(shown("c0")).toBeTruthy();
      expect(sizer()[0]).toContain("the longest channel of all");
      expect(sizer()[1]).toBe("$9,876,543");
      // The sizing row is no row to a reader, and neither row in view holds those values.
      expect(document.querySelector("[data-sizer]")?.getAttribute("aria-hidden")).toBe("true");
      expect(bodyRows().some((row) => row.textContent.includes("longest"))).toBe(false);
    });

    it("offers the full value on hover when long text is cut instead of wrapped", () => {
      const long = "Wholesale partners in the north-east region, including pop-up stores";
      const rows = [
        { [channel.name]: long, [revenue.name]: 10 },
        { [channel.name]: "online", [revenue.name]: 20 },
      ];
      const result = resultOf(rows);
      const { rerender } = render(<DataTable result={result} />);
      expect(shown(long).getAttribute("title")).toBeNull();

      const cells = { [channel.name]: { wrap: false } };
      rerender(<DataTable result={result} painted={{ cells }} />);
      expect(shown(long).getAttribute("title")).toBe(long);
      expect(shown("online").getAttribute("title")).toBeNull();
      expect(shown("$10.00").getAttribute("title")).toBeNull();
    });
  });
});
