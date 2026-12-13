// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import type { ContextOverview } from "@dipper/core/browser";
import { noteApi } from "./notes-api.ts";
import { FactualOverview } from "./overview.tsx";
import { blankNote } from "./editor.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps facts on screen and never asks for wording until requested, including after a source changes", async () => {
  const wording = vi.spyOn(noteApi, "wording").mockResolvedValue({ state: "Capped" });
  vi.spyOn(noteApi, "overview").mockResolvedValue({ ...view, wordingModel: "faux/small" });
  render(<FactualOverview id={app.id} />);
  const button = await screen.findByRole("button", { name: "Use lower-cost wording" });
  expect(wording).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByText(/monthly AI limit/);
  expect(screen.getByText(view.definition)).toBeDefined();
  expect(screen.getByText("Stale")).toBeDefined();
  expect(wording).toHaveBeenCalledExactlyOnceWith(app.id, view.evidenceKey);
});

const app = {
  id: "app:sales",
  kind: "App",
  title: "Sales",
  audience: "Finance",
  canEdit: true,
  path: "/apps/sales",
};
const metric = {
  ...app,
  id: "metric:orders.count",
  kind: "Metric",
  title: "Orders",
  path: "/metrics/orders.count",
};
const view: ContextOverview = {
  object: app,
  definition: "Total sales over time.",
  usedBy: [],
  changes: ["Sales changed"],
  dependencies: [{ ...metric, via: app.id, definition: "Paid orders only." }],
  cached: false,
  evidenceKey: "one",
  notes: [
    {
      ...blankNote(),
      home: metric.id,
      homeTitle: "Orders",
      type: "Decision",
      id: "note:one",
      title: "Order dates",
      status: "Stale",
      version: 1,
      revision: 1,
      checks: [],
      body: "Based on payment date.",
      approvedBy: "Alice",
      createdBy: "Alice",
      createdAt: "2026-11-02",
      at: "2026-11-02",
      audience: "Finance",
      canEdit: true,
    },
  ],
};
it("links a stale decision, its dependency and the definition to the originals", async () => {
  const read = vi.spyOn(noteApi, "overview").mockResolvedValue(view);
  render(<FactualOverview id={app.id} />);
  await screen.findByText(view.definition);
  expect(read).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Stale")).toBeDefined();
  expect(screen.getByText("Sales changed")).toBeDefined();
  expect(screen.getByRole("link", { name: /View definition/ }).getAttribute("href")).toBe(app.path);
  expect(screen.getByRole("link", { name: /Orders.*Metric/ }).getAttribute("href")).toContain(
    "tab=Overview",
  );
  fireEvent.click(screen.getByText("Order dates"));
  expect(screen.getByRole("link", { name: "Review note" }).getAttribute("href")).toContain(
    "note%3Aone",
  );
  expect(screen.queryByRole("textbox")).toBeNull();
});
it("opens a dependency in place and clears the source on loss of access", async () => {
  const read = vi
    .spyOn(noteApi, "overview")
    .mockResolvedValueOnce(view)
    .mockRejectedValue(new Error("No access"));
  const open = vi.fn();
  const page = render(<FactualOverview id={app.id} inspect={open} />);
  fireEvent.click(await screen.findByRole("button", { name: /Orders.*Metric/ }));
  expect(open).toHaveBeenCalledWith(metric.id);
  page.rerender(<FactualOverview id={metric.id} inspect={open} />);
  await screen.findByText(/Something went wrong/);
  expect(screen.queryByText("Order dates")).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});
