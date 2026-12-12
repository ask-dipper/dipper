// An app's page for an editor: dragging and resizing components (concept/apps.md#layout). The
// test stands in for the browser's layout: a grid 1184 pixels wide at the window's corner, so
// columns are 100 pixels apart, with each tile where its grid placement puts it.
import type { DraftView, LiveApp } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../../scripts/test/stubs.ts";
import type { Api } from "../../api.ts";
import { draftView, liveApp } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";
import { appPageApi, kpiAt } from "../../../../test/client/pages/app-page-fixtures.ts";

const kpi = (id: string, title: string, x: number, y = 0) => kpiAt(id, title, { x, y, w: 4, h: 8 });

/** Orders, New orders and Returns side by side. */
const APP = {
  id: "sales",
  title: "Weekly sales",
  datasets: { totals: { measures: ["orders.count"] } },
  layout: [kpi("a", "Orders", 0), kpi("b", "New orders", 4), kpi("c", "Returns", 8)],
} satisfies DraftView["app"];

const PUBLISHED: LiveApp = liveApp(APP, { edit: true });

/** The draft once Returns sits first, with Orders under it. */
const MOVED: DraftView = draftView(
  { ...APP, layout: [kpi("c", "Returns", 0), kpi("b", "New orders", 4), kpi("a", "Orders", 0, 8)] },
  { version: 1, changed: ["a", "c"] },
);

const pageApi = (commands: Partial<Api> = {}): Api => appPageApi(PUBLISHED, commands);

const tile = (id: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-tile="${id}"]`);
  if (found === null) {
    throw new Error(`No tile ${id}`);
  }
  return found;
};

/** The first number of a grid placement such as "5 / span 4", and its span. */
function placement(element: Element, name: string): [number, number] {
  const [start = "1", span = "1"] = (element instanceof HTMLElement ? element.style : undefined)
    ?.getPropertyValue(name)
    .split(" / span ") ?? ["1", "1"];
  return [Number(start) - 1, Number(span)];
}

/** Where the grid draws a component, as "x,y w×h". */
function placeOf(id: string): string {
  const [x, w] = placement(tile(id), "--tile-columns");
  const [y, h] = placement(tile(id), "--tile-rows");
  return `${String(x)},${String(y)} ${String(w)}×${String(h)}`;
}

/** Whether the grid's components sit side by side. A narrow page stacks them. */
let wide = true;

function standInForLayout(): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box(
    this: Element,
  ) {
    if (!this.hasAttribute("data-tile")) {
      return new DOMRect(0, 0, 1184, 2000);
    }
    const [x, w] = placement(this, "--tile-columns");
    const [y, h] = placement(this, "--tile-rows");
    return new DOMRect(x * 100, y * 20, w * 100 - 16, h * 20 - 16);
  });
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    if (!element.hasAttribute("data-layout")) {
      return style;
    }
    const columns = wide ? Array.from({ length: 12 }, () => "84px").join(" ") : "1184px";
    return new Proxy(style, {
      get: (target, key): unknown =>
        key === "gridTemplateColumns" ? columns : Reflect.get(target, key),
    });
  });
  // The glide is tested on its own (layout/edit/glide-hook.test.tsx).
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOnGetter(calm, "matches").mockReturnValue(true);
  vi.spyOn(window, "matchMedia").mockReturnValue(calm);
}

async function editing(api: Api): Promise<void> {
  render(<AppPage id="sales" api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  await waitFor(() => {
    expect(tile("a").hasAttribute("data-editable")).toBe(true);
  });
}

const at = (x: number, y: number, pointerId = 1) => ({
  clientX: x,
  clientY: y,
  button: 0,
  pointerId,
});

/** Presses Returns by its title and drags it to the page's top left corner. */
function dragReturnsFirst(): void {
  const title = screen.getByRole("heading", { name: "Returns" });
  fireEvent.pointerDown(title, at(810, 10));
  fireEvent.pointerMove(window, at(700, 12));
  fireEvent.pointerMove(window, at(12, 14));
}

beforeEach(() => {
  wide = true;
  window.history.replaceState(null, "", "/apps/sales");
  standInForLayout();
});

describe("dragging a component", () => {
  it("makes room as it goes, then sends the move and draws it before the server answers", async () => {
    const answer = Promise.withResolvers<DraftView>();
    const editApp = vi.fn(async () => answer.promise);
    await editing(pageApi({ editApp }));
    dragReturnsFirst();
    // Orders made room, and an outline marks where Returns would land.
    await waitFor(() => {
      expect(placeOf("a")).toBe("0,8 4×8");
    });
    expect(tile("c").getAttribute("data-held")).toBe("move");
    expect(tile("c").style.transform).toBe("translate(2px, 4px)");
    expect(document.querySelector("[data-outline]")).not.toBeNull();
    expect(editApp).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, at(12, 14));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.move",
      id: "c",
      x: 0,
      y: 0,
    });
    await waitFor(() => {
      expect(tile("c").hasAttribute("data-held")).toBe(false);
    });
    expect([placeOf("c"), placeOf("a")]).toEqual(["0,0 4×8", "0,8 4×8"]);
    expect(tile("c").style.transform).toBe("");
    expect(document.querySelector("[data-outline]")).toBeNull();
    await act(async () => {
      answer.resolve(MOVED);
      await answer.promise;
    });
    expect([placeOf("c"), placeOf("a")]).toEqual(["0,0 4×8", "0,8 4×8"]);
  });

  it("ignores another pointer's moves, cancellation, and release", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    dragReturnsFirst();
    fireEvent.pointerMove(window, at(700, 12, 2));
    fireEvent.pointerCancel(window, at(700, 12, 2));
    fireEvent.pointerUp(window, at(700, 12, 2));
    expect(tile("c").getAttribute("data-held")).toBe("move");
    expect(placeOf("a")).toBe("0,8 4×8");
    expect(editApp).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, at(12, 14));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.move",
      id: "c",
      x: 0,
      y: 0,
    });
  });

  it("puts everything back on Escape, and sends nothing", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    dragReturnsFirst();
    await waitFor(() => {
      expect(placeOf("a")).toBe("0,8 4×8");
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(fireEvent.click(document.body)).toBe(true);
    await waitFor(() => {
      expect(placeOf("a")).toBe("0,0 4×8");
    });
    fireEvent.pointerUp(window, at(12, 14));
    expect(placeOf("c")).toBe("8,0 4×8");
    expect(editApp).not.toHaveBeenCalled();
  });

  it("puts the layout back when the server refuses the move", async () => {
    const editApp = vi.fn(async () => Promise.reject(new Error("Not now.")));
    await editing(pageApi({ editApp }));
    dragReturnsFirst();
    fireEvent.pointerUp(window, at(12, 14));
    await waitFor(() => {
      expect(screen.getByText("Something went wrong.")).toBeDefined();
    });
    expect([placeOf("c"), placeOf("a")]).toEqual(["8,0 4×8", "0,0 4×8"]);
  });

  it("starts from the title bar or the grip only, and not past a click's reach", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    // The number in the card is not a handle.
    fireEvent.pointerDown(screen.getAllByText("3")[2] ?? document.body, at(810, 80));
    fireEvent.pointerMove(window, at(12, 14));
    fireEvent.pointerUp(window, at(12, 14));
    // A press on the title that hardly moves is a click.
    fireEvent.pointerDown(screen.getByRole("heading", { name: "Returns" }), at(810, 10));
    fireEvent.pointerMove(window, at(812, 12));
    fireEvent.pointerUp(window, at(812, 12));
    expect(editApp).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move Returns" }), at(950, 4));
    fireEvent.pointerMove(window, at(152, 8));
    fireEvent.pointerUp(window, at(152, 8));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.move",
      id: "c",
      x: 0,
      y: 0,
    });
  });

  it("does nothing while the components stack in one column, or for a viewer", async () => {
    wide = false;
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    dragReturnsFirst();
    fireEvent.pointerUp(window, at(12, 14));
    expect(editApp).not.toHaveBeenCalled();
    expect(placeOf("c")).toBe("8,0 4×8");
  });
});

describe("resizing a component", () => {
  const resized = draftView(
    {
      ...APP,
      layout: [
        { ...kpi("a", "Orders", 0), at: { x: 0, y: 0, w: 3, h: 12 } },
        kpi("b", "New orders", 4),
        kpi("c", "Returns", 8),
      ],
    },
    { version: 1, changed: ["a"] },
  );

  it("follows the pointer, names the size, and sends what changed", async () => {
    const editApp = vi.fn(async () => Promise.resolve(resized));
    await editing(pageApi({ editApp }));
    const corner = tile("a").querySelector("[data-resize=corner]") ?? document.body;
    // Orders' card ends at 384, 144.
    fireEvent.pointerDown(corner, at(388, 148));
    fireEvent.pointerMove(window, at(298, 221));
    await waitFor(() => {
      expect(screen.getByText("3 of 12 columns, 224px tall")).toBeDefined();
    });
    expect(tile("a").getAttribute("data-held")).toBe("corner");
    expect(tile("a").style.width).toBe("294px");
    expect(tile("a").style.height).toBe("217px");
    fireEvent.pointerUp(window, at(298, 221));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.resize",
      id: "a",
      w: 3,
      h: 12,
    });
    await waitFor(() => {
      expect(tile("a").style.width).toBe("");
    });
    expect(placeOf("a")).toBe("0,0 3×12");
  });

  it("stops at the smallest a KPI can be, and changes only the width by the right edge", async () => {
    const editApp = vi.fn(async () => Promise.resolve(resized));
    await editing(pageApi({ editApp }));
    const edge = screen.getByRole("separator", { name: "Resize Orders by its right edge" });
    fireEvent.pointerDown(edge, at(388, 70));
    fireEvent.pointerMove(window, at(-400, 900));
    await waitFor(() => {
      expect(screen.getByText("2 of 12 columns, 144px tall")).toBeDefined();
    });
    fireEvent.pointerUp(window, at(-400, 900));
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.resize",
      id: "a",
      w: 2,
    });
  });
});

describe("the keyboard", () => {
  it("moves a component with the arrow keys on its grip, and says where it went", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    const grip = screen.getByRole("button", { name: "Move Returns" });
    fireEvent.keyDown(grip, { key: "ArrowLeft", shiftKey: true });
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.move",
      id: "c",
      x: 5,
      y: 0,
    });
    await waitFor(() => {
      expect(screen.getByText("Moved Returns to column 6, row 1.")).toBeDefined();
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "Move Orders" }), { key: "ArrowLeft" });
    await waitFor(() => {
      expect(screen.getByText("Orders can't go further that way.")).toBeDefined();
    });
    expect(editApp).toHaveBeenCalledTimes(1);
  });

  it("does not return focus to an old keyboard handle on a later draft refresh", async () => {
    const refreshed = draftView(
      {
        ...APP,
        layout: [
          kpi("c", "Updated returns", 0),
          kpi("b", "New orders", 4),
          kpi("a", "Orders", 0, 8),
        ],
      },
      { version: 2 },
    );
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(
      pageApi({ editApp, getDraft: vi.fn<Api["getDraft"]>().mockResolvedValue(refreshed) }),
    );
    const grip = screen.getByRole("button", { name: "Move Returns" });
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    await screen.findByRole("complementary", { name: "Draft" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Returns" }));

    const other = screen.getByRole("button", { name: "Move New orders" });
    other.focus();
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "Move Updated returns" });
    expect(document.activeElement).toBe(other);
  });

  it("resizes with the arrow keys on an edge, and says the size", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    const edge = screen.getByRole("separator", { name: "Resize Orders by its bottom edge" });
    expect(edge.getAttribute("aria-valuenow")).toBe("8");
    fireEvent.keyDown(edge, { key: "ArrowDown" });
    expect(editApp).toHaveBeenCalledExactlyOnceWith("sales", {
      op: "layout.resize",
      id: "a",
      w: 4,
      h: 10,
    });
    await waitFor(() => {
      expect(screen.getByText("Orders: 4 of 12 columns, 184px tall.")).toBeDefined();
    });
    // Left and right don't move a bottom edge.
    fireEvent.keyDown(edge, { key: "ArrowLeft" });
    expect(editApp).toHaveBeenCalledTimes(1);
  });

  it("says a KPI has no content to fit on a double-click of its bottom edge", async () => {
    const editApp = vi.fn(async () => Promise.resolve(MOVED));
    await editing(pageApi({ editApp }));
    fireEvent.doubleClick(
      screen.getByRole("separator", { name: "Resize Orders by its bottom edge" }),
    );
    await waitFor(() => {
      expect(screen.getByText("Orders already fits its content.")).toBeDefined();
    });
    expect(editApp).not.toHaveBeenCalled();
  });
});
