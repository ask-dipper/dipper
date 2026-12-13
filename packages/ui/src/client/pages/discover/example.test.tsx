// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExampleDetail } from "./example.tsx";
import { exampleApi } from "./example-api.ts";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("cancels an alert trial before it reads any rows", async () => {
  vi.spyOn(exampleApi, "get").mockResolvedValue({
    id: "example:orders",
    version: 1,
    category: "Alerts",
    title: "Order count",
    author: "Dipper",
    audience: "Workspace",
    ready: true,
    description: "Check orders.",
    sample: "85 orders.",
    schedule: "0 9 * * *",
    scheduleInWords: "Daily at 9:00 AM",
    requirements: ["Orders"],
    condition: { measure: "orders.count", threshold: 100, comparison: "below" },
  });
  const check = vi.spyOn(exampleApi, "check");
  render(
    <ExampleDetail id="example:orders" close={vi.fn()}>
      Save
    </ExampleDetail>,
  );
  expect(await screen.findByText("85 orders.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Try once" }));
  expect(screen.getByRole("button", { name: "Check once" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel trial" }));
  expect(check).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Check once" })).toBeNull();
});
