import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { it, expect, vi, afterEach } from "bun:test";
import type { ModelView } from "@dipper/core/browser";
import { sampleSession } from "../../../../stories/sample.ts";
import { api } from "../../api.ts";
import { ModelPage } from "./data-model.tsx";
import { modelApi } from "./model-api.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const view: ModelView = {
  id: "model:shopify-sales",
  title: "Shopify sales",
  status: "Update available",
  installed: true,
  canEnterKeys: true,
  inputs: [],
  outputs: ["fct_sales"],
  metrics: [
    { name: "sales.net_revenue", title: "Net revenue", definition: "Net sales plus shipping." },
  ],
  splits: [],
  questions: [{ question: "Which orders count?", usual: "Exclude test orders." }],
  current: [],
  enables: [],
  changes: [{ path: "model/cubes/sales.yml", change: "Different" }],
};

it("shows the draft choices and differences without a removal action", async () => {
  vi.spyOn(modelApi, "get").mockResolvedValue(view);
  render(<ModelPage id={view.id}>Save</ModelPage>);
  expect(await screen.findByText("model/cubes/sales.yml")).toBeDefined();
  expect(screen.getByText(/Exclude test orders/)).toBeDefined();
  expect(screen.queryByRole("button", { name: /Remove|Delete|Publish|Replace/u })).toBeNull();
  expect(screen.getByText("Net sales plus shipping.")).toBeDefined();
});
it("opens the secure form only on a developer’s explicit request", async () => {
  vi.spyOn(modelApi, "get").mockResolvedValue({
    ...view,
    installed: false,
    changes: [],
    status: "Missing requirements",
    inputs: [
      {
        title: "Shopify Orders",
        source: "shopify_orders",
        connector: "connector:shopify",
        active: false,
        key: "Missing",
        form: true,
        tables: ["stg_shopify_orders__orders"],
        available: true,
      },
    ],
  });
  const { connectorApi } = await import("./connector-api.ts");
  vi.spyOn(api, "session").mockResolvedValue(sampleSession({ signedIn: true, picked: false }));
  const form = vi.spyOn(connectorApi, "form").mockRejectedValue(new Error("No form"));
  render(<ModelPage id={view.id}>Save</ModelPage>);
  const add = await screen.findByRole("button", { name: "Add key" });
  expect(form).not.toHaveBeenCalled();
  fireEvent.click(add);
  await waitFor(() => {
    expect(form).toHaveBeenCalledOnce();
  });
  expect(screen.queryByRole("button", { name: "Set up in chat" })).toBeNull();
});
