import type { LiveApp } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { appPageApi } from "../../../test/client/pages/app-page-fixtures.ts";
import { appSummary } from "../../../test/client/fake-api.ts";
import { reportWrote } from "../data/change-signal.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { SheetTabs } from "./tabs.tsx";

const tab = { id: "sheet-1", name: "Sheet1" };
const app: LiveApp = {
  id: "plan",
  title: "Sales plan",
  layout: [],
  can: {
    edit: false,
    setVisibility: false,
    setOwner: false,
    lock: false,
    archive: false,
    restore: false,
  },
  workbook: { version: 1, revision: 4, sheets: [{ ...tab, kind: "sheet", cells: {} }] },
};

test("a spreadsheet opens without draft or dashboard editing controls for a viewer", async () => {
  const getDraft = vi.fn(async () => Promise.reject(new Error("No dashboard draft")));
  render(<AppPage id={app.id} api={appPageApi(app, { getDraft })} />);
  expect(await screen.findByRole("heading", { name: app.title })).toBeDefined();
  expect(await screen.findByText("View only")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Add sheet" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(getDraft).not.toHaveBeenCalled();
});

test("an agent edit offers to reload the newer workbook without replacing the open grid", async () => {
  const getApp = vi.fn(async () => Promise.resolve(app));
  const listApps = async () =>
    Promise.resolve([appSummary(app.id, app.title, { workbookRevision: 5, can: app.can })]);
  render(<AppPage id={app.id} api={appPageApi(app, { getApp, listApps })} />);
  expect(await screen.findByText("View only")).toBeDefined();
  act(reportWrote);
  const reload = await screen.findByRole("button", { name: "Reload" });
  expect(getApp).toHaveBeenCalledTimes(1);
  fireEvent.click(reload);
  expect(await screen.findByText("View only")).toBeDefined();
  expect(getApp).toHaveBeenCalledTimes(2);
});

test("an editor can name and add a blank sheet, reserving existing names regardless of case", () => {
  const add = vi.fn();
  const select = vi.fn();
  render(
    <SheetTabs
      tabs={[tab, { id: "plan", name: "Plan" }]}
      gridId="grid"
      active={tab.id}
      select={select}
      add={add}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  expect(select).toHaveBeenCalledWith("plan");
  fireEvent.click(screen.getByRole("button", { name: "Add sheet" }));
  const name = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.change(name, { target: { value: "plan" } });
  const submit = screen.getByRole("button", { name: "Add blank sheet" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.change(name, { target: { value: "Forecast" } });
  fireEvent.click(submit);
  expect(add).toHaveBeenCalledWith("Forecast");
});
