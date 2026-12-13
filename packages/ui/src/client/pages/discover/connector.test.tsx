// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { it, expect, afterEach, vi } from "vitest";
import { ApiError } from "../../api.ts";
import type { ConnectorView } from "@dipper/core/browser";
import { ConnectorPage } from "./connector.tsx";
import { connectorApi } from "./connector-api.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show(developer: boolean) {
  const data: ConnectorView = {
    id: "connector:shopify",
    title: "Shopify",
    available: true,
    sharedKey: true,
    developer,
    active: 1,
    sources: [
      {
        title: "Shopify Orders",
        source: "shopify_orders",
        active: true,
        form: true,
        key: "Missing",
        named: false,
        readers: [],
        readersKnown: true,
        uses: [],
        tables: [],
        fastest: "daily",
      },
    ],
  };
  vi.spyOn(connectorApi, "get").mockResolvedValue(data);
  render(<ConnectorPage id={data.id}>Save</ConnectorPage>);
}
it("asks before turning off an unused source and explains what stays", async () => {
  const remove = vi
    .spyOn(connectorApi, "remove")
    .mockRejectedValue(new ApiError("A run is queued", { code: "conflict" }));
  show(true);
  const turn = await screen.findByRole("button", { name: "Turn off Shopify Orders" });
  fireEvent.click(turn);
  expect(screen.getByText(/loaded data and key stay/i)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Turn off Shopify Orders" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, turn off" }));
  await waitFor(() => {
    expect(screen.getByText("A run is queued")).toBeDefined();
  });
  expect(remove).toHaveBeenCalledOnce();
});
it("shows an unused source to viewers without key or source controls", async () => {
  show(false);
  expect(await screen.findByText("Nothing reads it")).toBeDefined();
  expect(screen.queryByRole("button", { name: /Turn off|Add key/u })).toBeNull();
});
