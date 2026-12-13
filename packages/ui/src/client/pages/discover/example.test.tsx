import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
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
    conditionInWords: "Order count falls below 100.",
    condition: { measure: "orders.count", threshold: 100, comparison: "below" },
  });
  const check = vi.spyOn(exampleApi, "check");
  render(
    <ExampleDetail id="example:orders" close={vi.fn()}>
      Save
    </ExampleDetail>,
  );
  expect(await screen.findByText("85 orders.")).toBeDefined();
  expect(screen.getByText("Order count falls below 100.")).toBeDefined();
  expect(screen.getByText("orders.count")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Try once" }));
  expect(screen.getByRole("button", { name: "Check once" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel trial" }));
  expect(check).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Check once" })).toBeNull();
});

it("does not repeat a saved routine’s description under an empty section", async () => {
  const prompt = "Report the change in weekly orders.";
  vi.spyOn(exampleApi, "get").mockResolvedValue({
    id: "example:weekly",
    version: 1,
    category: "Routines",
    title: "Order check",
    author: "Sam",
    audience: "Only me",
    ready: true,
    description: prompt,
    prompt,
    sample: "Order volume grew by 3%.",
    schedule: "0 9 * * 1",
    scheduleInWords: "Mondays at 9:00 AM",
    requirements: ["Orders"],
  });
  render(
    <ExampleDetail id="example:weekly" close={vi.fn()}>
      Save
    </ExampleDetail>,
  );
  expect(await screen.findByText("Order volume grew by 3%.")).toBeDefined();
  expect(screen.queryByRole("heading", { name: "What it does" })).toBeNull();
  expect(screen.queryByText(prompt)).toBeNull();
});
