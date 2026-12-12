import { Suspense } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import { stubGlobal, restoreStubs } from "../../../../../../scripts/test/stubs.ts";
import { sampleSession } from "../../../../stories/sample.ts";
import { matchRoute } from "../../navigation/router.tsx";
import { appRoutes } from "../../routes.tsx";

const FAILED_PRODUCTS = /Shopify products, Failed/u;
const SUCCESSFUL_PRODUCTS = /Shopify products, Succeeded/u;

function openDemo() {
  const match = matchRoute(
    appRoutes({ ...sampleSession({ role: "developer" }), sampleDataHealth: true }),
    "/data-health",
  );
  if (match === undefined) {
    throw new Error("No Data health route.");
  }
  return render(<Suspense fallback={null}>{match.route.page(match.params)}</Suspense>);
}

afterEach(() => {
  window.localStorage.clear();
  restoreStubs();
});

test("Acme's Data health demo inspects and retries a sample failure without calling the server", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("The demo must not call the server."));
  stubGlobal("fetch", fetch);
  window.localStorage.setItem("dipper.runs-range", "1h");
  const page = openDemo();
  await act(async () => {
    // Wait for the matched route's lazy module to resolve before reading its UI.
    await import("./acme-data-health.tsx");
  });
  expect(screen.getByText("Sample data", { exact: true })).toBeDefined();
  const loads = within(await screen.findByRole("region", { name: "Loads" }));
  fireEvent.click(await loads.findByRole("button", { name: /^History of Shopify orders/u }));
  const dialog = await screen.findByRole("dialog", { name: "Shopify orders history" });
  const history = within(dialog);
  expect(await history.findByText("All days")).toBeDefined();
  expect(history.queryByRole("button", { name: /^Load history/u })).toBeNull();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(loads.queryByRole("button", { name: /^Run .* now/u })).toBeNull();
  expect(loads.queryByRole("button", { name: /^How often/u })).toBeNull();

  fireEvent.click(await screen.findByRole("button", { name: FAILED_PRODUCTS }));
  const details = within(await screen.findByRole("dialog", { name: "Shopify products run" }));
  expect(await details.findByText(/Too Many Requests/u)).toBeDefined();
  const retry = details.getByRole("button", { name: "Simulate retry" });
  fireEvent.click(retry);
  expect(await screen.findByRole("button", { name: SUCCESSFUL_PRODUCTS })).toBeDefined();
  expect(screen.getByRole("button", { name: FAILED_PRODUCTS })).toBeDefined();
  expect(details.getByRole("status").textContent).toContain("Sample retry succeeded");
  expect(retry.getAttribute("aria-disabled")).toBe("true");

  page.unmount();
  openDemo();
  expect(await screen.findByRole("button", { name: FAILED_PRODUCTS })).toBeDefined();
  expect(screen.queryByRole("button", { name: SUCCESSFUL_PRODUCTS })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
