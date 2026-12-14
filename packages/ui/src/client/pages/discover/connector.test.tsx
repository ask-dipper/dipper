import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { it, expect, afterEach, vi, beforeEach } from "bun:test";
import { sampleSession } from "../../../../stories/sample.ts";
import { api, ApiError } from "../../api.ts";
import type { ConnectorView } from "@dipper/core/browser";
import { AddKey } from "./source-key.tsx";
import { ConnectorPage } from "./connector.tsx";
import { connectorApi } from "./connector-api.ts";
import { CALENDAR } from "../../../../test/client/fake-api.ts";

// Times are written in the client's time zone, which the page reads with calendar.get.
beforeEach(() => {
  vi.spyOn(api, "calendar").mockResolvedValue(CALENDAR);
});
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
it("requires the developer's own session before displaying any key fields", async () => {
  vi.spyOn(api, "session").mockResolvedValue(sampleSession({ picked: true, signedIn: true }));
  const form = vi.spyOn(connectorApi, "form").mockRejectedValue(new Error("unexpected form"));
  show(true);
  fireEvent.click(await screen.findByRole("button", { name: "Add key" }));
  expect(await screen.findByText(/Sign in as yourself/u)).toBeDefined();
  expect(form).not.toHaveBeenCalled();
});
it("keeps an unavailable key separate from a missing key", () => {
  render(<AddKey row={{ source: "shopify_orders", form: true, key: "Unknown", named: false }} />);
  expect(screen.queryByRole("button", { name: "Add key" })).toBeNull();
});
it("writes the day a source was turned on in the client's time zone, not the browser's", async () => {
  // 3 AM in London on Dec 13 is still Dec 12 in New York, where the tests' browser runs.
  vi.spyOn(api, "calendar").mockResolvedValue({ weekStart: "monday", timezone: "Europe/London" });
  vi.spyOn(connectorApi, "get").mockResolvedValue({
    id: "connector:shopify",
    title: "Shopify",
    available: true,
    sharedKey: true,
    developer: false,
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
        enabled: { by: "sam@acme.com", at: "2025-12-13T03:00:00Z" },
      },
    ],
  });
  render(<ConnectorPage id="connector:shopify">Save</ConnectorPage>);
  expect(await screen.findByText("Turned on by sam@acme.com on Dec 13, 2025")).toBeDefined();
});
