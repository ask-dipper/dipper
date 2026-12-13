import type { LiveApp, Workbook, WorkbookSheet, WarehouseRefresh } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { appPageApi } from "../../../test/client/pages/app-page-fixtures.ts";
import { appSummary, draftView } from "../../../test/client/fake-api.ts";
import { reportWrote } from "../data/change-signal.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { ApiError } from "../response.ts";
import { PageChatProvider } from "../page-chat.ts";
import { hasWorkbookUpdate } from "./access.ts";
import { WarehouseBar } from "./warehouse.tsx";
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

test("an editor can name and add a blank sheet, reserving existing names regardless of case", async () => {
  const add = vi.fn();
  const select = vi.fn();
  render(
    <SheetTabs
      tabs={[tab, { id: "plan", name: "Plan" }]}
      gridId="grid"
      active={tab.id}
      select={select}
      actions={{ blank: add, upload: vi.fn(), available: 5000 }}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
  expect(select).toHaveBeenCalledWith("plan");
  await chooseSheet("Blank sheet");
  const name = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.change(name, { target: { value: "plan" } });
  const submit = screen.getByRole("button", { name: "Add blank sheet" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.change(name, { target: { value: "Forecast" } });
  fireEvent.click(submit);
  expect(add).toHaveBeenCalledWith("Forecast");
});

async function chooseSheet(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: "Add sheet" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

test("CSV preview is local, cancellation sends nothing, and a failed import leaves the preview open", async () => {
  const upload = vi.fn(async () =>
    Promise.reject(
      new ApiError("The spreadsheet has changed. Reload it.", { code: "invalid_input" }),
    ),
  );
  const actions = { blank: vi.fn(), upload, available: 100 };
  render(
    <SheetTabs tabs={[tab]} gridId="grid" active={tab.id} select={vi.fn()} actions={actions} />,
  );
  const start = async () => {
    await chooseSheet("Upload CSV");
    const file = new File(["SKU,Growth\n002,5%"], "Assumptions.csv");
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file] } });
    expect(await screen.findByText("002")).toBeDefined();
    expect(screen.getByText("Percent")).toBeDefined();
    expect(screen.getByDisplayValue("Assumptions")).toBeDefined();
  };
  await start();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(upload).not.toHaveBeenCalled();
  await start();
  const submit = screen.getByRole("button", { name: "Import sheet" });
  const name = screen.getByRole("textbox", { name: "Sheet name" });
  fireEvent.change(name, { target: { value: "SHEET1" } });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.change(name, { target: { value: "Rates" } });
  fireEvent.click(submit);
  expect(await screen.findByText(/spreadsheet has changed/u)).toBeDefined();
  expect(screen.getByText("002")).toBeDefined();
  expect(upload).toHaveBeenCalledTimes(1);
  expect(upload).toHaveBeenCalledWith(
    "Rates",
    expect.objectContaining({ A2: { text: "002" }, B2: { value: 0.05, format: "0%" } }),
  );
  expect(actions.blank).not.toHaveBeenCalled();
});

test("reviews the exact workbook draft and names its consumers before publishing", async () => {
  const plan = {
    ...app,
    can: { ...app.can, edit: true },
    draft: { version: 7, published: true, changes: 1, updatedAt: "2026-01-01" },
  };
  const output = {
    id: "total",
    name: "quarter_total",
    range: "C2",
    protected: true,
    sheetId: tab.id,
    consumers: ["Leadership"],
  };
  const view = draftView(plan, {
    version: 7,
    outputs: [output],
    review: {
      outputs: [output],
      total: 1,
      changes: [
        { sheet: "Sheet1", address: "C2", before: 2100, after: 2520, formula: "=SUM(A2:B2)" },
      ],
    },
  });
  const publishDraft = vi.fn(async () =>
    Promise.resolve({ app: appSummary(plan.id, plan.title), message: "Published." }),
  );
  const api = appPageApi(plan, { getDraft: async () => Promise.resolve(view), publishDraft });
  render(<AppPage api={api} id={app.id} />);
  fireEvent.click(await screen.findByRole("button", { name: "Review draft" }));
  expect(await screen.findByText("quarter_total")).toBeDefined();
  expect(screen.getByText(/Leadership/)).toBeDefined();
  expect(screen.getByText("=SUM(A2:B2)")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  expect(publishDraft).toHaveBeenCalledWith(app.id, 7);
});

test("a linked tab identifies its source and read-only state beside the visible grid", async () => {
  const workbook: NonNullable<LiveApp["workbook"]> = {
    version: 1,
    revision: 1,
    sheets: [
      {
        id: "stable",
        kind: "output",
        name: "Revenue",
        label: "Operating plan · quarter_revenue",
        cells: {},
        source: { app: "operating-plan", id: "quarter" },
      },
    ],
  };
  render(<AppPage id={app.id} api={appPageApi({ ...app, workbook })} />);
  expect(await screen.findByText("Read-only")).toBeDefined();
  expect(screen.getByText(/Operating plan · quarter_revenue/)).toBeDefined();
});

test("Warehouse data opens the real chat without sending a message or changing the grid", async () => {
  const ask = vi.fn();
  const actions = { blank: vi.fn(), upload: vi.fn(), available: 100 };
  render(
    <PageChatProvider value={{ ask, open: vi.fn(), conversations: [] }}>
      <SheetTabs tabs={[tab]} gridId="grid" active={tab.id} select={vi.fn()} actions={actions} />
    </PageChatProvider>,
  );
  await chooseSheet("Warehouse data");
  expect(ask).toHaveBeenCalledWith({ text: "" });
  expect(actions.blank).not.toHaveBeenCalled();
  expect(actions.upload).not.toHaveBeenCalled();
});

test("Ask Dipper can report a failed refresh without a revision or a change to the cells", () => {
  const linked = {
    id: "orders",
    name: "Orders",
    kind: "output",
    cells: { A1: { value: 10 } },
    source: { app: "plan", id: "orders" },
  } satisfies WorkbookSheet;
  const sheet: Workbook = { version: 1, revision: 8, sheets: [linked] };
  const stale = { ...sheet, sheets: [{ ...linked, stale: "Refresh failed" }] };
  expect(hasWorkbookUpdate(sheet, stale)).toBe(true);
  expect(hasWorkbookUpdate(stale, sheet)).toBe(true);
  expect(hasWorkbookUpdate(stale, { ...sheet, revision: 7 })).toBe(false);
  expect(hasWorkbookUpdate(sheet, structuredClone(sheet))).toBe(false);
  expect(hasWorkbookUpdate(sheet, { ...sheet, revision: 9 })).toBe(true);
});

test("the source explains restricted data and only editors can make a permitted copy", async () => {
  const placed = {
    rows: [],
    columns: [],
    preview: "a".repeat(64),
    refreshedAt: "2026-12-01T12:00:00Z",
  };
  const sheet = {
    id: "actuals",
    name: "Actuals",
    kind: "warehouse",
    cells: {},
    placement: placed,
    source: { dataset: { measures: ["orders.count"] }, layout: "flat" },
    status: { loadedAt: placed.refreshedAt, truncated: true, canSnapshot: false },
  } satisfies Extract<WorkbookSheet, { kind: "warehouse" }>;
  const copy = vi.fn(async () => Promise.resolve());
  const { rerender } = render(
    <WarehouseBar timezone="America/Los_Angeles" sheet={sheet} copy={copy} />,
  );
  expect(screen.getByText("Read-only")).toBeDefined();
  expect(screen.getByText(/Limited result/u)).toBeDefined();
  expect(screen.getByText(/4:00 AM/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Make editable copy" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Warehouse source" }));
  expect(await screen.findByText("orders.count")).toBeDefined();
  // On a phone there isn't room for the date next to the source button.
  const refreshed = screen.getByText("Last refreshed", { selector: "dt" });
  expect(refreshed.nextElementSibling?.textContent).toContain("4:00 AM");
  expect(screen.getByText(/everyone in the workspace/u)).toBeDefined();
  fireEvent.keyDown(document, { key: "Escape" });
  const permitted = { ...sheet, status: { ...sheet.status, canSnapshot: true } };
  rerender(<WarehouseBar timezone="America/Los_Angeles" sheet={permitted} copy={undefined} />);
  expect(screen.queryByRole("button", { name: "Make editable copy" })).toBeNull();
  rerender(<WarehouseBar timezone="America/Los_Angeles" sheet={permitted} copy={copy} />);
  fireEvent.click(screen.getByRole("button", { name: "Make editable copy" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create copy" }));
  expect(copy).toHaveBeenCalledWith("Actuals copy");
});

test("a refresh shows affected references, leaves the original on cancel and confirms only the reviewed change", async () => {
  const sheet = {
    id: "actuals",
    name: "Actuals",
    kind: "warehouse",
    cells: {},
    placement: {
      rows: [],
      columns: [],
      preview: "a".repeat(64),
      refreshedAt: "2026-12-01T12:00:00Z",
    },
    source: { dataset: { measures: ["orders.count"] }, layout: "flat" },
  } satisfies Extract<WorkbookSheet, { kind: "warehouse" }>;
  const confirm = "b".repeat(64);
  const refresh = vi.fn(async (token?: string): Promise<WarehouseRefresh> =>
    Promise.resolve(
      token === confirm
        ? { status: "refreshed", revision: 6, affected: [], message: "Updated" }
        : {
            status: "review",
            revision: 5,
            affected: ["Sheet1!A1", "revenue_goal"],
            message: "Missing values will return #N/A.",
            confirm,
          },
    ),
  );
  const { rerender } = render(
    <WarehouseBar timezone="America/Los_Angeles" sheet={sheet} copy={undefined} />,
  );
  expect(screen.queryByRole("button", { name: "Refresh warehouse data" })).toBeNull();
  rerender(
    <WarehouseBar timezone="America/Los_Angeles" sheet={sheet} copy={vi.fn()} refresh={refresh} />,
  );
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: "Refresh warehouse data" }));
  open();
  expect(await screen.findByText("Sheet1!A1")).toBeDefined();
  expect(screen.getByText("revenue_goal")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(refresh).toHaveBeenCalledTimes(1);
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Apply refresh" }));
  expect(refresh).toHaveBeenLastCalledWith(confirm);
});

test("rechecks an open linked spreadsheet when the reader returns and removes the grid on access loss", async () => {
  const linked: LiveApp = {
    ...app,
    workbook: {
      version: 1,
      revision: 1,
      sheets: [
        {
          id: "sales",
          name: "Sales",
          kind: "output",
          source: { app: "plan", id: "total" },
          label: "Plan · revenue",
          cells: { A1: { value: 1234 } },
        },
      ],
    },
  };
  const getApp = vi
    .fn(async (): Promise<LiveApp> =>
      Promise.reject(new ApiError("This data is restricted.", { code: "restricted" })),
    )
    .mockResolvedValueOnce(linked);
  render(<AppPage id={app.id} api={appPageApi(linked, { getApp })} />);
  expect(await screen.findByText(/Linked to Plan/)).toBeDefined();
  fireEvent.focus(window);
  expect(await screen.findByText("Spreadsheet unavailable")).toBeDefined();
  expect(screen.queryByRole("tabpanel")).toBeNull();
  expect(screen.queryByText(/Linked to Plan/)).toBeNull();
});

function managedTabs() {
  const manage = vi.fn(async () => Promise.resolve());
  const select = vi.fn();
  render(
    <SheetTabs
      gridId="grid"
      tabs={[
        tab,
        { id: "plan", name: "Plan", locked: true },
        { id: "data", name: "Orders", kind: "warehouse" },
      ]}
      active={tab.id}
      select={select}
      manage={manage}
    />,
  );
  return { manage, select };
}
test("only the active sheet has a menu button and right-click addresses the inactive tab", async () => {
  const { manage, select } = managedTabs();
  expect(screen.getAllByRole("button", { name: /Sheet menu for/ })).toHaveLength(1);
  fireEvent.contextMenu(screen.getByRole("tab", { name: "Plan" }));
  const unlock = await screen.findByRole("menuitem", { name: "Unlock sheet" });
  expect(screen.getByRole("menuitem", { name: /Delete sheet/ }).hasAttribute("data-disabled")).toBe(
    true,
  );
  fireEvent.click(unlock);
  expect(manage).toHaveBeenCalledWith({ op: "lockSheet", sheetId: "plan", locked: false });
  expect(select).not.toHaveBeenCalled();
});
test("the active tab menu moves one place and the extra button never breaks tab navigation", async () => {
  const { select, manage } = managedTabs();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Sheet1" }), { key: "ArrowRight" });
  expect(select).toHaveBeenCalledWith("plan");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Plan" }));
  fireEvent.keyDown(screen.getByRole("button", { name: "Sheet menu for Sheet1" }), {
    key: "Enter",
  });
  expect(
    (await screen.findByRole("menuitem", { name: "Move left" })).hasAttribute("data-disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("menuitem", { name: "Move right" }));
  expect(manage).toHaveBeenCalledWith({ op: "moveSheet", sheetId: tab.id, position: 2 });
});
test("rename checks names case insensitively and a source never offers to unlock or duplicate its cells", async () => {
  const { manage } = managedTabs();
  fireEvent.contextMenu(screen.getByRole("tab", { name: "Orders" }));
  const rename = await screen.findByRole("menuitem", { name: /Rename/ });
  expect(screen.queryByRole("menuitem", { name: /Unlock|Lock sheet|Duplicate/ })).toBeNull();
  fireEvent.click(rename);
  const field = await screen.findByRole("textbox", { name: "Sheet name" });
  const submit = screen.getByRole("button", { name: "Rename sheet" });
  fireEvent.change(field, { target: { value: "plan" } });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.change(field, { target: { value: "Daily orders" } });
  fireEvent.click(submit);
  expect(manage).toHaveBeenCalledWith({ op: "renameSheet", sheetId: "data", name: "Daily orders" });
});
test("the sheet deletion prompt cancels without editing and sends the exact confirmed name", async () => {
  const { manage } = managedTabs();
  const open = async () => {
    fireEvent.keyDown(screen.getByRole("tab", { name: "Sheet1" }), { shiftKey: true, key: "F10" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete sheet/ }));
    await screen.findByRole("dialog", { name: /Delete Sheet1/ });
  };
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(manage).not.toHaveBeenCalled();
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Delete sheet" }));
  expect(manage).toHaveBeenCalledWith({ op: "deleteSheet", sheetId: tab.id, name: "Sheet1" });
});
test("viewers have no sheet menu even on right-click", () => {
  render(<SheetTabs gridId="grid" tabs={[tab]} active={tab.id} select={vi.fn()} />);
  fireEvent.contextMenu(screen.getByRole("tab"));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.queryByRole("button", { name: /Sheet menu/ })).toBeNull();
});

test("dragging a tab can jump over several tabs without changing the selection or accepting external drops", () => {
  const { manage, select } = managedTabs();
  const first = screen.getByRole("tab", { name: "Sheet1" });
  const last = screen.getByRole("tab", { name: "Orders" });
  const dataTransfer = new DataTransfer();
  fireEvent.drop(last, { dataTransfer });
  expect(manage).not.toHaveBeenCalled();
  fireEvent.dragStart(first, { dataTransfer });
  fireEvent.dragOver(last, { dataTransfer, clientX: 80 });
  fireEvent.drop(last, { dataTransfer, clientX: 80 });
  expect(manage).toHaveBeenCalledWith({ op: "moveSheet", sheetId: tab.id, position: 3 });
  expect(select).not.toHaveBeenCalled();
  fireEvent.dragEnd(first);
  fireEvent.drop(last, { dataTransfer });
  expect(manage).toHaveBeenCalledTimes(1);
});
