import type { App } from "@dipper/core/browser";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it } from "bun:test";
import {
  menuOf,
  pageApi,
  sentOps,
  startEditing,
  withFields,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import { draftView } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("keeps viewing actions out of edit mode and leaves section headings move-only", async () => {
  render(<AppPage id="sales" api={pageApi()} />);
  await startEditing();
  expect(
    screen.queryByRole("button", {
      name: /^(Export|Alert me|Ask about this|Card actions|Actions for )/,
    }),
  ).toBeNull();
  const section = screen.getByRole("button", { name: "Move More" }).closest("[data-tile]");
  expect(section?.querySelector("[data-resize]")).toBeNull();
  expect(screen.getByLabelText("Resize Orders by its right edge")).toBeDefined();
});

it("adds a section between rows and keeps old dividers at the standard height", async () => {
  const app: App = {
    id: "sales",
    title: "Sales",
    layout: [
      { type: "section", title: "More", id: "more", at: { x: 0, y: 0, w: 12, h: 9 } },
      { type: "markdown", text: "Details", id: "details", at: { x: 0, y: 9, w: 12, h: 8 } },
    ],
  };
  const editApp = sentOps(app);
  render(<AppPage id="sales" api={pageApi({ editApp }, app)} />);
  await startEditing();
  fireEvent.click(screen.getByRole("button", { name: "Insert at row 3" }));
  fireEvent.click(await screen.findByRole("button", { name: "Section" }));
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({
    op: "component.add",
    component: { type: "section", title: "New section" },
    at: { x: 0, y: 3, w: 12, h: 3 },
  });
});

it("starts a blank Markdown note from an empty grid", async () => {
  const app: App = { id: "sales", title: "Sales", layout: [] };
  const editApp = sentOps(app).mockImplementation(async (_app, op) => {
    if (op.op !== "component.add") {
      throw new Error("Expected a new note");
    }
    return Promise.resolve(
      draftView({ ...app, layout: [{ ...op.component, at: { x: 0, y: 0, w: 12, h: 8 } }] }),
    );
  });
  render(<AppPage id="sales" api={pageApi({ editApp }, app)} />);
  await startEditing();
  fireEvent.click(screen.getByRole("button", { name: "Insert at row 0" }));
  fireEvent.click(await screen.findByRole("button", { name: "Markdown" }));
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({
    op: "component.add",
    component: { type: "markdown", text: "" },
  });
  const menu = await screen.findByRole("complementary", { name: "Edit note" });
  expect(document.activeElement).toBe(within(menu).getByLabelText("Text"));
  expect(within(menu).getByPlaceholderText("Add a title (optional)")).toBeDefined();
});

it("duplicates the selected card below it with a fresh id and the same dataset", async () => {
  const editApp = sentOps();
  render(<AppPage id="sales" api={pageApi({ editApp })} />);
  await startEditing();
  fireEvent.click(within(await menuOf("Orders")).getByRole("button", { name: "Duplicate" }));
  const op = editApp.mock.calls[0]?.[1];
  expect(op).toMatchObject({
    op: "component.add",
    component: { dataset: "totals", field: "orders.count" },
    at: { x: 0, y: 8, w: 4, h: 8 },
  });
  expect(op).not.toMatchObject({ component: { id: "orders" } });
});

it.each([
  ["Show dates", { dates: true }],
  ["Show sparkline", { sparkline: true }],
  ["Reset formatting", { format: null }],
])("edits KPI %s", async (name, set) => {
  const app = withFields("orders", { format: { compact: true } });
  const data = {
    ...app,
    datasets: {
      ...app.datasets,
      totals: { measures: ["orders.count"], timeDimension: { dimension: "orders.date" } },
    },
  };
  const editApp = sentOps(data);
  render(<AppPage id="sales" api={pageApi({ editApp }, data)} />);
  await startEditing();
  fireEvent.click(
    within(await menuOf("Orders")).getByRole(name === "Reset formatting" ? "button" : "checkbox", {
      name,
    }),
  );
  expect(editApp).toHaveBeenCalledWith("sales", { op: "component.update", id: "orders", set });
});

it("leaves the editor open when a press outside the comparison choices dismisses them", async () => {
  render(<AppPage id="sales" api={pageApi()} />);
  await startEditing();
  const menu = await menuOf("Orders");
  fireEvent.keyDown(within(menu).getByRole("combobox", { name: "Compare with" }), {
    key: "ArrowDown",
  });
  expect(screen.getByRole("listbox")).toBeDefined();
  fireEvent.pointerDown(document.documentElement);
  expect(menu.isConnected).toBe(true);
});

it("sets which direction is better without changing the value", async () => {
  const editApp = sentOps();
  render(<AppPage id="sales" api={pageApi({ editApp })} />);
  await startEditing();
  fireEvent.keyDown(
    within(await menuOf("Orders")).getByRole("combobox", { name: "Better result" }),
    { key: "ArrowDown" },
  );
  const lower = screen.getByRole("option", { name: "Lower is better" });
  fireEvent.pointerDown(lower);
  fireEvent.click(lower);
  expect(editApp).toHaveBeenCalledWith("sales", {
    op: "component.update",
    id: "orders",
    set: { better: "lower" },
  });
});

it("duplicates a card immediately below its displayed row under a legacy heading", async () => {
  const app: App = {
    id: "sales",
    title: "Sales",
    layout: [
      { id: "heading", type: "section", title: "Sales", at: { x: 0, y: 0, w: 12, h: 20 } },
      {
        id: "note",
        type: "markdown",
        title: "Notes",
        text: "Details",
        at: { x: 0, y: 20, w: 12, h: 4 },
      },
    ],
  };
  const editApp = sentOps(app);
  render(<AppPage id="sales" api={pageApi({ editApp }, app)} />);
  await startEditing();
  fireEvent.click(within(await menuOf("Notes")).getByRole("button", { name: "Duplicate" }));
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({ at: { y: 7 } });
});

it("reads whole percentages for a KPI formatted as a percent", async () => {
  const app = withFields("orders", {
    format: { style: "percent" },
    compare: { label: "goal", value: 0.1 },
  });
  const editApp = sentOps(app);
  render(<AppPage id="sales" api={pageApi({ editApp }, app)} />);
  await startEditing();
  const input = within(await menuOf("Orders")).getByLabelText("Target (%)");
  expect(input).toHaveProperty("value", "10");
  fireEvent.change(input, { target: { value: "25" } });
  fireEvent.blur(input);
  expect(editApp.mock.calls[0]?.[1]).toMatchObject({
    set: { compare: { label: "goal", value: 0.25 } },
  });
});

it("sets a fixed target only after a number is entered", async () => {
  const editApp = sentOps();
  render(<AppPage id="sales" api={pageApi({ editApp })} />);
  await startEditing();
  const menu = within(await menuOf("Orders"));
  expect(menu.queryByLabelText("Show sparkline")).toBeNull();
  fireEvent.keyDown(menu.getByRole("combobox", { name: "Compare with" }), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "Fixed target" }));
  expect(editApp).not.toHaveBeenCalled();
  const box = menu.getByLabelText("Target");
  fireEvent.change(box, { target: { value: "42" } });
  fireEvent.blur(box);
  expect(editApp).toHaveBeenCalledWith("sales", {
    op: "component.update",
    id: "orders",
    set: { compare: { value: 42, label: "target" } },
  });
});
