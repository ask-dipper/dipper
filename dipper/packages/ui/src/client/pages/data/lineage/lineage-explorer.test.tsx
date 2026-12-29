// What a developer can do in the Lineage view: pick, focus, and open an item, search, check
// freshness, and refresh, on the explorer alone and inside the Data page.
import { traceConnected } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { ComponentProps } from "react";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import {
  SAMPLE_LINEAGE,
  SAMPLE_LINEAGE_NO_DAGSTER,
} from "../../../../../stories/sample-lineage.ts";
import { sampleApi } from "../../../../../stories/sample.ts";
import { navigate } from "../../../navigation/router.tsx";
import { DataPage } from "../data.tsx";
import { LineageExplorer } from "./lineage-explorer.tsx";

const CONNECTED = traceConnected(SAMPLE_LINEAGE.edges, "model:fct_sales");

const revealed = mock<(card: Element) => void>();

beforeEach(() => {
  revealed.mockClear();
  // happy-dom lays nothing out, and lines are drawn only between cards that have a size.
  spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(10, 20, 200, 60),
  );
  spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function reveal(
    this: HTMLElement,
  ) {
    revealed(this);
  });
});

afterEach(() => {
  mock.restore();
});

function explore(more: Partial<ComponentProps<typeof LineageExplorer>> = {}) {
  const calls = { onFocusNode: mock(), onOpenNode: mock(), onRefresh: mock() };
  const drawn = render(
    <LineageExplorer
      graph={SAMPLE_LINEAGE}
      focusId="model:fct_sales"
      clock={{ now: HEALTH_NOW, timezone: "America/New_York" }}
      {...calls}
      {...more}
    />,
  );
  return { ...calls, lines: () => drawn.container.querySelectorAll("path[stroke-width]") };
}

const labelOf = (shown: HTMLElement): string | null => shown.getAttribute("aria-label");
const card = (name: RegExp): HTMLElement => screen.getByRole("button", { name });
const cards = (): HTMLElement[] =>
  screen.getAllByRole("region").flatMap((column) => [...column.querySelectorAll("button")]);
const nodeOf = (id: string) => SAMPLE_LINEAGE.nodes.find((node) => node.id === id);

test("opens on what the focus connects to, brought into view once", () => {
  const { lines } = explore();
  const focus = card(/^fct_sales,/);
  expect(labelOf(focus)).toBe("fct_sales, model, focus, has an unpublished draft");
  expect(focus.getAttribute("aria-current")).toBe("true");
  expect(cards()).toHaveLength(CONNECTED.nodeIds.size);
  expect(lines()).toHaveLength(CONNECTED.edgeIds.size);
  expect(screen.getAllByRole("region").map(labelOf)).toEqual([
    "Raw",
    "Staging",
    "Intermediate",
    "Models",
    "Cubes",
    "Apps & routines",
  ]);
  fireEvent.click(card(/^Sales, cube/));
  expect(revealed).toHaveBeenCalledTimes(1);
  expect(revealed).toHaveBeenCalledWith(focus);
});

test("a click shows an item's details and trace, and a second click or Escape closes them", () => {
  const { onFocusNode, onOpenNode, lines } = explore();
  const margins = card(/^Margins, cube/);
  fireEvent.click(margins);
  const details = screen.getByRole("region", { name: "Selected: Margins" });
  expect(details.textContent).toBe(
    "MarginsCubeGross margin after discounts and COGS.Built from: 1Used by: 1Focus hereOpen in Cubes",
  );
  expect(margins.getAttribute("aria-pressed")).toBe("true");
  expect(card(/^Sales, cube/).className).toContain("opacity-55");
  expect(card(/^fct_sales,/).className).toContain("opacity-100");
  const traced = [...lines()].filter((line) => line.getAttribute("stroke-width") === "2");
  expect(traced).toHaveLength(
    [...traceConnected(SAMPLE_LINEAGE.edges, "cube:margins").edgeIds].filter((id) =>
      CONNECTED.edgeIds.has(id),
    ).length,
  );

  fireEvent.click(screen.getByRole("button", { name: "Focus here" }));
  expect(onFocusNode).toHaveBeenCalledExactlyOnceWith(nodeOf("cube:margins"));
  fireEvent.click(screen.getByRole("button", { name: "Open in Cubes" }));
  expect(onOpenNode).toHaveBeenCalledExactlyOnceWith(nodeOf("cube:margins"));

  const closers = [
    () => fireEvent.click(margins),
    () => fireEvent.keyDown(margins, { key: "Escape" }),
    () => fireEvent.click(screen.getByRole("button", { name: "Close details" })),
  ];
  for (const close of closers) {
    if (screen.queryByText("Built from:") === null) {
      fireEvent.click(margins);
    }
    close();
    expect(screen.queryByText("Built from:")).toBeNull();
    expect(margins.getAttribute("aria-pressed")).toBe("false");
  }
});

test("a double-click focuses anything but an app, a routine, or Home", () => {
  const { onFocusNode } = explore();
  fireEvent.doubleClick(card(/^Daily pulse, app/));
  expect(onFocusNode).not.toHaveBeenCalled();
  fireEvent.doubleClick(card(/^Orders, cube/));
  expect(onFocusNode).toHaveBeenCalledExactlyOnceWith(nodeOf("cube:orders"));
});

test("each kind says what it is and where it opens", () => {
  explore({ initialScope: "all" });
  const says = [
    [/^Shopify orders, raw$/, "12 minutes ago · 20,163 rows loaded", "Open in Raw tables"],
    [/^stg_shopify_orders__orders, staging$/, "6 columns", "Open in Staging"],
    [/^int_order_economics, intermediate$/, "18 columns", "Open in Staging"],
    [/^fct_orders, model$/, "14 columns", "Open in Models"],
    [/^Orders, cube$/, "As of 9:08 AM · 6 columns", "Open in Cubes"],
    [/^Daily pulse, app$/, "Published app", "Open app"],
    [/^Morning revenue brief, routine$/, "Checks this data", "Open routine"],
    [/^Home, home$/, "Home tiles", "Open Home"],
  ] as const;
  for (const [name, footer, open] of says) {
    const each = card(name);
    expect(each.textContent).toEndWith(footer);
    fireEvent.click(each);
    expect(screen.getByRole("button", { name: open })).not.toBeNull();
  }
});

test("a search with no matches offers everything, then every item", () => {
  explore();
  fireEvent.change(screen.getByLabelText("Filter connected items…"), {
    target: { value: " VISITS " },
  });
  expect(screen.getByText("Nothing connected to this item matches “ VISITS ”.")).not.toBeNull();
  fireEvent.click(screen.getByText("Search everything"));
  expect(cards().map(labelOf)).toEqual(["Visits, cube"]);

  const box = screen.getByLabelText("Find in everything…");
  fireEvent.change(box, { target: { value: "nothing like it" } });
  expect(screen.getByText("No items match “nothing like it”.")).not.toBeNull();
  expect(screen.queryByText("Search everything")).toBeNull();
  fireEvent.click(screen.getByText("Clear search"));
  expect(cards()).toHaveLength(SAMPLE_LINEAGE.nodes.length);
});

test("Freshness marks what is stale and what reads it", () => {
  const { lines } = explore();
  const amber = () => [...lines()].filter((line) => line.classList.contains("stroke-warning"));
  expect(labelOf(card(/^Margins,/))).toBe("Margins, cube");
  expect(amber()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Freshness" }));
  expect(labelOf(card(/^Margins,/))).toBe("Margins, cube, Stale · yesterday");
  expect(labelOf(card(/^Sales,/))).toBe("Sales, cube, Stale input");
  expect(labelOf(card(/^Shopify orders,/))).toBe("Shopify orders, raw");
  expect(amber()).not.toHaveLength(0);
  fireEvent.click(card(/^Margins,/));
  expect(screen.getByText("Upstream costs stale.")).not.toBeNull();
});

test("says why raw tables are missing without Dagster", () => {
  explore({ graph: SAMPLE_LINEAGE_NO_DAGSTER });
  expect(screen.queryByRole("region", { name: "Raw" })).toBeNull();
  expect(
    screen.getByText(/^Data as it first arrives isn’t shown, because Dipper couldn’t check it: /),
  ).not.toBeNull();
});

test.each([
  [
    "load health, when only the loads couldn't be read",
    { dagsterWarning: "Dagster timed out." },
    ["Can’t show what’s up to date: Dagster timed out."],
  ],
  [
    "staging tables, when only the contract couldn't be read",
    { stagingWarning: "The toolkit is too old." },
    ["Some tables may be missing: The toolkit is too old."],
  ],
  [
    "both at once, when one reason explains both",
    { dagsterWarning: "The toolkit is too old.", stagingWarning: "The toolkit is too old." },
    ["Can’t show what’s up to date, and some tables may be missing: The toolkit is too old."],
  ],
  [
    "raw and staging tables, without Dagster",
    { dagsterConnected: false, stagingWarning: "The toolkit is too old." },
    [
      "Data as it first arrives isn’t shown, because Dipper can’t see what’s been loaded.",
      "Some tables may be missing: The toolkit is too old.",
    ],
  ],
])("says why it lacks %s", (_, warnings, notes) => {
  explore({ graph: { ...SAMPLE_LINEAGE, ...warnings } });
  expect(screen.getByRole("region", { name: "Raw" })).not.toBeNull();
  expect(
    screen.getAllByText(/^Can’t show|isn’t shown|missing/u).map((note) => note.textContent),
  ).toEqual(notes);
});

test("on the Data page, Refresh reads again, and Focus and Open lead to the item's page", async () => {
  const getLineage = mock(async () => Promise.resolve(SAMPLE_LINEAGE));
  navigate("/data/orders?view=lineage");
  render(<DataPage cube="orders" layers api={sampleApi({ getLineage })} />);
  const model = await screen.findByRole("button", { name: /^fct_orders, model/ });
  expect(getLineage).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Update this map" }));
  await waitFor(() => {
    expect(getLineage).toHaveBeenCalledTimes(2);
  });
  expect(model.isConnected).toBe(true);

  fireEvent.doubleClick(model);
  expect(window.location.href).toEndWith("/data/models/fct_orders?view=lineage");
  fireEvent.click(model);
  fireEvent.click(screen.getByRole("button", { name: "Open in Models" }));
  expect(window.location.href).toEndWith("/data/models/fct_orders");
});
