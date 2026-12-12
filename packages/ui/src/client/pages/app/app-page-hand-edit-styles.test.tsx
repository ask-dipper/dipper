// A chart's series styles in its Edit menu (concept/apps.md#series-styles): an editor picks each
// series' color from the theme's eight and draws a line dashed or dotted, each change one
// component.update op.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "bun:test";
import type { Api } from "../../api.ts";
import { AppPage } from "./app-page.tsx";
import {
  menuOf,
  pageApi,
  sentOps,
  startEditing,
  withFields,
} from "../../../../test/client/pages/hand-edit-page.tsx";

/** The chart's Series part in its open menu, on an app where it has `fields`. */
async function stylesOf(
  fields: Readonly<Record<string, unknown>> = {},
  answer: Readonly<Record<string, unknown>> = fields,
) {
  const app = withFields("trend", fields);
  const editApp = sentOps(withFields("trend", answer));
  const runDataset = vi.fn(pageApi().runDataset);
  render(<AppPage id="sales" api={pageApi({ editApp, runDataset }, app)} />);
  await startEditing();
  const menu = await menuOf("By status");
  const part = within(menu).getByRole("region", { name: "Series" });
  await within(part).findByRole("group", { name: "Count" });
  return { editApp, runDataset, part };
}

const update = (set: Readonly<Record<string, unknown>>): Parameters<Api["editApp"]> => [
  "sales",
  { op: "component.update", id: "trend", set },
];

const pressed = (group: HTMLElement): (string | null)[] =>
  within(group)
    .getAllByRole("button", { pressed: true })
    .map((button) => button.getAttribute("aria-label"));

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("lists each series under its name with the color it is drawn in pressed", async () => {
  const { part } = await stylesOf();
  expect(pressed(within(part).getByRole("group", { name: "Count" }))).toEqual(["Color 1"]);
  // The chart names this measure Sales.
  expect(pressed(within(part).getByRole("group", { name: "Sales" }))).toEqual(["Color 2"]);
});

it("sets a series' color to a palette slot, and gives it back its own", async () => {
  const { editApp, part } = await stylesOf({ colors: { "orders.count": 5 } });
  const sales = within(part).getByRole("group", { name: "Sales" });
  expect(within(sales).queryByRole("button", { name: "Automatic color" })).toBeNull();
  fireEvent.click(within(sales).getByRole("button", { name: "Color 7" }));
  const count = within(part).getByRole("group", { name: "Count" });
  fireEvent.click(within(count).getByRole("button", { name: "Automatic color" }));
  await waitFor(() => {
    expect(editApp.mock.calls).toEqual([
      update({ colors: { "orders.count": 5, "orders.total": 7 } }),
      update({ colors: { "orders.total": 7 } }),
    ]);
  });
});

it("offers no dashes on a bar chart, whose series aren't lines", async () => {
  const { part } = await stylesOf();
  expect(within(part).queryByRole("button", { name: "A dashed line" })).toBeNull();
});

it("draws a line chart's series dashed or dotted, and solid again", async () => {
  const { editApp, part } = await stylesOf({ type: "line" });
  const sales = within(part).getByRole("group", { name: "Sales" });
  expect(pressed(sales)).toContain("A solid line");
  fireEvent.click(within(sales).getByRole("button", { name: "A dashed line" }));
  fireEvent.click(within(sales).getByRole("button", { name: "A dotted line" }));
  fireEvent.click(within(sales).getByRole("button", { name: "A solid line" }));
  await waitFor(() => {
    expect(editApp.mock.calls).toEqual([
      update({ strokes: { "orders.total": "dashed" } }),
      update({ strokes: { "orders.total": "dotted" } }),
      update({ strokes: null }),
    ]);
  });
});

it("keeps the menu open and the data as it is when a color or a dash comes back", async () => {
  // The server answers with the draft the edit made, as the real one does.
  const answer = {
    type: "line",
    colors: { "orders.total": 7 },
    strokes: { "orders.total": "dashed" },
  };
  const { runDataset, part } = await stylesOf({ type: "line" }, answer);
  const runs = runDataset.mock.calls.length;
  const sales = within(part).getByRole("group", { name: "Sales" });
  fireEvent.click(within(sales).getByRole("button", { name: "Color 7" }));
  await screen.findByRole("complementary", { name: "Draft" });
  await waitFor(() => {
    expect(pressed(sales)).toEqual(["Color 7", "A dashed line"]);
  });
  expect(sales.isConnected).toBe(true);
  expect(screen.getByRole("complementary", { name: "Edit By status" })).toBeTruthy();
  expect(runDataset).toHaveBeenCalledTimes(runs);
});
