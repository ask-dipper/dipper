import type { LineageNode } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import {
  SAMPLE_LINEAGE,
  SAMPLE_LINEAGE_NO_DAGSTER,
} from "../../../../../stories/sample-lineage.ts";
import { LineageExplorer } from "./lineage-explorer.tsx";

const CLOCK = { now: HEALTH_NOW, timezone: "America/New_York" };

function renderExplorer(overrides: Partial<Parameters<typeof LineageExplorer>[0]> = {}): {
  readonly onFocusNode: ReturnType<typeof vi.fn<(node: LineageNode) => void>>;
  readonly onOpenNode: ReturnType<typeof vi.fn<(node: LineageNode) => void>>;
  readonly onRefresh: ReturnType<typeof vi.fn<() => void>>;
} {
  const onFocusNode = vi.fn<(node: LineageNode) => void>();
  const onOpenNode = vi.fn<(node: LineageNode) => void>();
  const onRefresh = vi.fn<() => void>();
  render(
    <LineageExplorer
      graph={SAMPLE_LINEAGE}
      focusId="model:fct_sales"
      clock={CLOCK}
      onFocusNode={onFocusNode}
      onOpenNode={onOpenNode}
      onRefresh={onRefresh}
      {...overrides}
    />,
  );
  return { onFocusNode, onOpenNode, onRefresh };
}

describe("LineageExplorer", () => {
  it("shows the connected neighborhood by default and reveals all nodes on Whole stack", () => {
    renderExplorer();
    expect(screen.getByRole("button", { name: /fct_sales/u })).toBeDefined();
    expect(screen.getByRole("button", { name: /Daily pulse/u })).toBeDefined();
    expect(screen.queryByRole("button", { name: /Visits/u })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Whole stack" }));
    expect(screen.getByRole("button", { name: /Visits/u })).toBeDefined();
    expect(screen.getByRole("button", { name: /Shopify sessions/u })).toBeDefined();
  });

  it("inspects a clicked card, toggles off on second click, and closes on Escape", () => {
    renderExplorer();
    const ordersCard = screen.getByRole("button", { name: /fct_orders/u });
    fireEvent.click(ordersCard);

    const inspector = screen.getByLabelText("Selected: fct_orders");
    expect(within(inspector).getByText(/Built from:/u).textContent).toBe("Built from: 2");
    expect(within(inspector).getByText(/Used by:/u).textContent).toBe("Used by: 2");

    fireEvent.click(ordersCard);
    expect(screen.queryByLabelText("Selected: fct_orders")).toBeNull();

    fireEvent.click(ordersCard);
    const reopened = screen.getByLabelText("Selected: fct_orders");
    fireEvent.keyDown(reopened, { key: "Escape" });
    expect(screen.queryByLabelText("Selected: fct_orders")).toBeNull();
  });

  it("handles Focus here, Open action, and double-click navigation rules", () => {
    const { onFocusNode, onOpenNode } = renderExplorer();

    const ordersCard = screen.getByRole("button", { name: /fct_orders/u });
    fireEvent.click(ordersCard);
    fireEvent.click(screen.getByRole("button", { name: "Focus here" }));
    expect(onFocusNode).toHaveBeenCalledWith(expect.objectContaining({ id: "model:fct_orders" }));

    fireEvent.click(screen.getByRole("button", { name: "Open in Models" }));
    expect(onOpenNode).toHaveBeenCalledWith(expect.objectContaining({ id: "model:fct_orders" }));

    fireEvent.doubleClick(ordersCard);
    expect(onFocusNode).toHaveBeenCalledTimes(2);

    const appCard = screen.getByRole("button", { name: /Daily pulse/u });
    fireEvent.doubleClick(appCard);
    expect(onFocusNode).toHaveBeenCalledTimes(2);
  });

  it("filters by search text and offers a way out when nothing matches", () => {
    renderExplorer();
    const box = screen.getByRole("searchbox", { name: "Filter connected items…" });
    fireEvent.change(box, { target: { value: "margin" } });
    expect(screen.getByRole("button", { name: /Margins/u })).toBeDefined();
    expect(screen.queryByRole("button", { name: /Orders/u })).toBeNull();

    fireEvent.change(box, { target: { value: "sessions" } });
    expect(screen.getByText("Nothing connected to this item matches “sessions”.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Search the whole stack" }));
    expect(screen.getByRole("button", { name: /Shopify sessions/u })).toBeDefined();

    const wide = screen.getByRole("searchbox", { name: "Filter the whole stack…" });
    fireEvent.change(wide, { target: { value: "zebra" } });
    expect(screen.getByText("No items match “zebra”.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: /Margins/u })).toBeDefined();
  });

  it("marks the selected card and keeps its stale warning", () => {
    renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Freshness" }));
    const costsCard = screen.getByRole("button", { name: /stg_shopify_costs__sale_costs/u });
    expect(costsCard.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(costsCard);
    expect(costsCard.getAttribute("aria-pressed")).toBe("true");
    expect(within(costsCard).getByText(/Stale/u)).toBeDefined();
    expect(costsCard.className).toContain("border-warning");
    expect(screen.getByRole("button", { name: /^fct_sales, model, .*focus/u })).toBeDefined();
  });

  it("names a cube's kind once in the inspector", () => {
    renderExplorer();
    fireEvent.click(screen.getByRole("button", { name: /^Margins/u }));
    const inspector = screen.getByRole("region", { name: "Selected: Margins" });
    expect(within(inspector).queryByText("Cube · Cube")).toBeNull();
    expect(within(inspector).getByText("Cube")).toBeDefined();
  });

  it("toggles Freshness badges and propagates downstream stale input status", () => {
    renderExplorer();
    const toggle = screen.getByRole("button", { name: "Freshness" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const costsCard = screen.getByRole("button", { name: /stg_shopify_costs__sale_costs/u });
    expect(within(costsCard).getByText(/Stale/u)).toBeDefined();

    const intCard = screen.getByRole("button", { name: /int_order_economics/u });
    expect(within(intCard).getByText("Stale input")).toBeDefined();
  });

  it("shows a fallback notice when Dagster is disconnected", () => {
    renderExplorer({ graph: SAMPLE_LINEAGE_NO_DAGSTER, focusId: "model:fct_orders" });
    expect(screen.getByText(/Raw tables are hidden because Dagster didn.t answer/u)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /fct_orders/u }));
    const inspector = screen.getByLabelText("Selected: fct_orders");
    expect(within(inspector).queryByText(/shopify_orders_dlt_load/u)).toBeNull();
  });
});
