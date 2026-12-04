// @vitest-environment happy-dom
// A chart's reference lines in its Edit menu (concept/apps.md#hand-edits): an editor adds, changes,
// and removes them within the rules of reference lines, each change one component.update op.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import {
  startEditing,
  menuOf,
  pageApi,
  sentOps,
  withFields,
} from "../../../../test/client/pages/hand-edit-page.tsx";
import { AppPage } from "./app-page.tsx";
import type { Api } from "../../api.ts";

const TARGET = { value: 100, label: "Goal" };

/** The chart's lines in its open menu, after opening it on an app where it has `lines`. */
async function linesOf(lines: readonly unknown[] = []) {
  const app = withFields("trend", lines.length === 0 ? {} : { reference_lines: lines });
  const editApp = sentOps(app);
  await editing(pageApi({ editApp }, app));
  const menu = await menuOf("By status");
  return { editApp, part: within(menu).getByRole("region", { name: "Reference lines" }) };
}

const update = (set: Readonly<Record<string, unknown>>) => [
  "sales",
  { op: "component.update", id: "trend", set },
];

async function editing(api: Api): Promise<void> {
  render(<AppPage id="sales" api={api} />);
  await startEditing();
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps/sales");
});

it("adds a target near the chart's values, and an average of its first measure", async () => {
  const { editApp, part } = await linesOf();
  fireEvent.click(within(part).getByRole("button", { name: "Add target line" }));
  fireEvent.click(within(part).getByRole("button", { name: "Add average line" }));
  await waitFor(() => {
    expect(editApp.mock.calls).toEqual([
      update({ reference_lines: [{ value: 3, label: "Target" }] }),
      // The chart draws two measures, so an average names the one it is of.
      update({
        reference_lines: [
          { value: 3, label: "Target" },
          { how: "average", of: "orders.count" },
        ],
      }),
    ]);
  });
});

it("changes a target's value and color, and keeps text that isn't a number out", async () => {
  const { editApp, part } = await linesOf([TARGET]);
  const value = within(part).getByRole("textbox", { name: "Value" });
  fireEvent.change(value, { target: { value: "lots" } });
  fireEvent.blur(value);
  fireEvent.change(value, { target: { value: "$1,500" } });
  fireEvent.blur(value);
  fireEvent.click(within(part).getByRole("button", { name: "good" }));
  await waitFor(() => {
    expect(editApp.mock.calls).toEqual([
      update({ reference_lines: [{ value: 1500, label: "Goal" }] }),
      update({ reference_lines: [{ value: 1500, label: "Goal", color: "good" }] }),
    ]);
  });
});

it("turns a target into a median of a measure, keeping its label", async () => {
  const { editApp, part } = await linesOf([TARGET]);
  fireEvent.click(within(part).getByRole("button", { name: "The chart’s median" }));
  expect(editApp).toHaveBeenCalledExactlyOnceWith(
    ...update({ reference_lines: [{ how: "median", of: "orders.count", label: "Goal" }] }),
  );
});

it("picks the measure an average is of", async () => {
  const { editApp, part } = await linesOf([{ how: "average", of: "orders.count" }]);
  pickChoice(within(part).getByRole("combobox", { name: "Of" }), "Total");
  expect(editApp).toHaveBeenCalledExactlyOnceWith(
    ...update({ reference_lines: [{ how: "average", of: "orders.total" }] }),
  );
});

it("removes the last line, which removes reference_lines", async () => {
  const { editApp, part } = await linesOf([TARGET]);
  fireEvent.click(within(part).getByRole("button", { name: "Remove the line" }));
  expect(editApp).toHaveBeenCalledExactlyOnceWith(...update({ reference_lines: null }));
});

it("adds no fifth line", async () => {
  const { part } = await linesOf([TARGET, TARGET, TARGET, TARGET]);
  expect(within(part).queryByRole("button", { name: "Add target line" })).toBeNull();
  expect(part.textContent).toContain("A chart takes at most 4 lines.");
});

it("has no reference lines for a table or for bars that run sideways", async () => {
  const app = withFields("trend", { horizontal: true });
  await editing(pageApi({}, app));
  const chart = await menuOf("By status");
  expect(within(chart).queryByRole("region", { name: "Reference lines" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  const table = await menuOf("Count and total");
  expect(within(table).queryByRole("region", { name: "Reference lines" })).toBeNull();
});

it("has no reference lines for a line chart with a right axis, which the check refuses", async () => {
  const app = withFields("trend", { type: "line", right: ["orders.total"] });
  await editing(pageApi({}, app));
  const chart = await menuOf("By status");
  expect(within(chart).queryByRole("region", { name: "Reference lines" })).toBeNull();
});
