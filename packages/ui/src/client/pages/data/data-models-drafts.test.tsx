// @vitest-environment happy-dom
// A dbt model's draft on the Data page's Models layer (concept/interface.md#drafts-in-the-app).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ApiError, type Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ACME_CUBES } from "../../../../stories/sample-data.ts";
import {
  SALES_DRAFT,
  SALES_EDIT_KEPT,
  SALES_EDIT_PREVIEW,
  SALES_PREVIEW,
  sampleModelDrafts,
} from "../../../../stories/sample-model-drafts.ts";
import { sampleModels } from "../../../../stories/sample-models.ts";
import { ModelsPage } from "./data-models.tsx";
import { ModelBrowse } from "./model-browse.tsx";

const developer = (commands: Partial<Api> = {}): Api =>
  fakeApi({
    listCubes: async () => Promise.resolve(ACME_CUBES),
    ...sampleModels(),
    ...sampleModelDrafts(commands),
  });

const card = async () => within(await screen.findByRole("region", { name: "fct_sales" }));
const rowOf = async (column: string) =>
  (await screen.findByRole("rowheader", { name: new RegExp(`^${column}`) })).closest("tr");

test("marks a model with a draft, and shows its columns against the published model", async () => {
  render(<ModelsPage api={developer()} model="fct_sales" />);
  const shown = await card();
  expect(shown.getByText("Draft")).toBeDefined();
  expect(shown.getByText(/Draft last changed by maya@acme.com/)).toBeDefined();
  expect(
    await shown.findByText(
      "The check passed Nov 18. It built 48,210 rows, and all 9 tests passed.",
    ),
  ).toBeDefined();
  expect((await rowOf("discount_code"))?.textContent).toContain("new");
  expect((await rowOf("net_revenue"))?.textContent).toContain("changed");
  expect((await rowOf("is_return"))?.textContent).toContain("removed");
  expect((await rowOf("sale_id"))?.textContent).not.toMatch(/new|changed|removed/);
});

test("shows and retries a failed read of the published columns under a draft", async () => {
  const { getModel } = sampleModels();
  const read = vi.fn(getModel).mockRejectedValueOnce(new ApiError("Could not read dbt."));
  render(<ModelsPage api={developer({ getModel: read })} model="fct_sales" />);
  const shown = await card();
  expect(await shown.findByText("Could not read dbt.")).toBeDefined();
  fireEvent.click(shown.getByRole("button", { name: "Retry" }));
  expect((await rowOf("discount_code"))?.textContent).toContain("new");
});

test("returns to the Columns tab when the visible draft is removed", () => {
  const model = { name: "sales", layer: "models" as const, group: "Your models", columns: 0 };
  const api = fakeApi({});
  const props = {
    model,
    listed: [model],
    builtFrom: [],
    usedBy: [],
    columns: { state: "loaded" as const, value: [] },
    readRows: async () => api.getModelRows("sales"),
    readSql: async () => api.getModelSql("sales"),
  };
  const { rerender } = render(
    <ModelBrowse
      {...props}
      draft={{ columns: "Draft columns", changes: "Draft changes", bar: null }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "changes" }));
  expect(screen.getByText("Draft changes")).toBeDefined();
  rerender(<ModelBrowse {...props} />);
  expect(screen.queryByRole("button", { name: "changes" })).toBeNull();
  expect(screen.getByRole("button", { name: "columns" }).getAttribute("aria-pressed")).toBe("true");
});

test("shows the SQL as publishing would change it", async () => {
  render(<ModelsPage api={developer()} model="fct_sales" />);
  fireEvent.click((await card()).getByRole("button", { name: "changes" }));
  const file = await screen.findByRole("figure");
  expect(within(file).getByText("transform/models/marts/shopify/fct_sales.sql")).toBeDefined();
  expect(within(file).getByText(/orders\.discount_code,/).textContent).toContain("added: ");
  expect(within(file).getByText(/lines\.is_return/).textContent).toContain("removed: ");
});

test("waits for a passed check of this version before it may publish", async () => {
  const { check } = SALES_PREVIEW;
  const earlier = {
    ...SALES_PREVIEW,
    ...(check === undefined ? {} : { check: { ...check, current: false } }),
  };
  render(
    <ModelsPage
      api={developer({ previewModelDraft: async () => Promise.resolve(earlier) })}
      model="fct_sales"
    />,
  );
  const shown = await card();
  expect(await shown.findByText(/The last check built an earlier version/)).toBeDefined();
  expect(shown.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("publishes the version it showed once asked, and says the model is rebuilding", async () => {
  const publishKeptDraft = vi.fn(async () => Promise.resolve());
  render(<ModelsPage api={developer({ publishKeptDraft })} model="fct_sales" />);
  const publish = (await card()).getByRole("button", { name: "Publish" });
  await waitFor(() => {
    expect(publish.hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(publish);
  const dialog = within(await screen.findByRole("dialog", { name: "Publish fct_sales?" }));
  expect(await dialog.findByText(/Dipper then rebuilds the model/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
  await waitFor(() => {
    expect(publishKeptDraft).toHaveBeenCalledWith({ kind: "dbt", name: "fct_sales", version: 3 });
  });
  expect(
    await screen.findByText("Published fct_sales. Dipper is rebuilding it now."),
  ).toBeDefined();
});

test.each([
  { label: "Publish", command: "publishKeptDraft" },
  { label: "Discard", command: "discardKeptDraft" },
])("$label confirms the version shown before a refresh", async ({ label, command }) => {
  const submit = vi.fn(async () => Promise.resolve());
  const { check, ...preview } = SALES_PREVIEW;
  const previewModelDraft = vi.fn(async () => Promise.resolve(SALES_PREVIEW));
  const api = developer({ previewModelDraft, [command]: submit });
  render(<ModelsPage api={api} model="fct_sales" />);
  const shown = await card();
  await shown.findByText(/The check passed/);
  fireEvent.click(shown.getByRole("button", { name: label }));
  const dialog = within(await screen.findByRole("dialog"));

  previewModelDraft.mockResolvedValue({
    ...preview,
    version: 4,
    ...(check === undefined ? {} : { check: { ...check, current: false } }),
  });
  act(reportWrote);
  await shown.findByText(/The last check built an earlier version/);
  fireEvent.click(dialog.getByRole("button", { name: label }));

  await waitFor(() => {
    expect(submit).toHaveBeenCalledWith({ kind: "dbt", name: "fct_sales", version: 3 });
  });
});

test("shows the draft again when it changed since the page showed it", async () => {
  const publishKeptDraft = vi.fn(async () =>
    Promise.reject(new ApiError("The draft changed since you read it.", { code: "conflict" })),
  );
  render(<ModelsPage api={developer({ publishKeptDraft })} model="fct_sales" />);
  const publish = (await card()).getByRole("button", { name: "Publish" });
  await waitFor(() => {
    expect(publish.hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(publish);
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Publish" }),
  );
  expect(await screen.findByText(/The draft changed since you opened it/)).toBeDefined();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("discards the draft once asked", async () => {
  const discardKeptDraft = vi.fn(async () => Promise.resolve());
  render(<ModelsPage api={developer({ discardKeptDraft })} model="fct_sales" />);
  fireEvent.click((await card()).getByRole("button", { name: "Discard" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/Nothing published changes/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Discard" }));
  await waitFor(() => {
    expect(discardKeptDraft).toHaveBeenCalledWith({
      kind: "dbt",
      name: SALES_DRAFT.name,
      version: 3,
    });
  });
  expect(await screen.findByText("Discarded the draft of fct_sales.")).toBeDefined();
});

test("a model with no draft shows none", async () => {
  render(<ModelsPage api={developer()} model="fct_orders" />);
  expect(await screen.findByRole("region", { name: "fct_orders" })).toBeDefined();
  expect(screen.queryByText("Draft")).toBeNull();
  expect(screen.queryByRole("button", { name: "changes" })).toBeNull();
});

/** The picker's row for a model, by its address, once the picker in the heading opens. */
async function picked(heading: string, list: string) {
  const title = await screen.findByRole("heading", { level: 1, name: heading });
  fireEvent.click(within(title).getByRole("button"));
  const rows = await screen.findByRole("navigation", { name: list });
  return (name: string) => {
    const row = within(rows)
      .getAllByRole("link")
      .find((link) => (link.getAttribute("href") ?? "").endsWith(`/${name}`));
    if (row === undefined) {
      throw new Error(`The picker doesn't list ${name}.`);
    }
    return within(row);
  };
}

test("marks a model with a draft in the picker, and no other", async () => {
  render(<ModelsPage api={developer()} model="fct_returns" />);
  const row = await picked("fct_returns", "Models");
  const mark = await row("fct_sales").findByRole("img", { name: "Draft" });
  expect(mark.getAttribute("title")).toBe("Draft");
  expect(row("fct_returns").queryByRole("img", { name: "Draft" })).toBeNull();
  expect(row("fct_orders").queryByRole("img", { name: "Draft" })).toBeNull();
});

test("marks a staging model with a draft in the picker, and never a cleaned table", async () => {
  const listModels = async () => [
    ...(await sampleModels().listModels()),
    {
      name: "stg_wholesale__orders",
      file: "transform/models/staging/stg_wholesale__orders.sql",
      layer: "staging" as const,
      columns: 0,
      cubes: [],
      models: [],
      sources: [],
      readBy: [],
    },
  ];
  const listKeptDrafts = async () =>
    Promise.resolve([
      { ...SALES_DRAFT, name: "stg_wholesale__orders" },
      { ...SALES_DRAFT, name: "stg_shopify_orders__orders" },
    ]);
  render(
    <ModelsPage
      api={developer({ listModels, listKeptDrafts })}
      layer="staging"
      model="stg_shopify_orders__refunds"
    />,
  );
  const row = await picked("stg_shopify_orders__refunds", "Staging tables");
  expect(await row("stg_wholesale__orders").findByRole("img", { name: "Draft" })).toBeDefined();
  expect(row("stg_shopify_orders__orders").queryByRole("img", { name: "Draft" })).toBeNull();
});

test("renders a file-based dbt.edit draft with file diff, check status, marked columns, and controls", async () => {
  const api = developer({
    getModelDraft: async () => Promise.resolve(SALES_EDIT_KEPT),
    previewModelDraft: async () => Promise.resolve(SALES_EDIT_PREVIEW),
  });
  render(<ModelsPage api={api} model="fct_sales" />);
  const shown = await card();
  expect(shown.getByText("Draft")).toBeDefined();
  expect(
    await shown.findByText(
      "The check passed Nov 18. It built 48,210 rows, and all 9 tests passed.",
    ),
  ).toBeDefined();
  expect((await rowOf("discount_code"))?.textContent).toContain("new");
  expect((await rowOf("net_revenue"))?.textContent).toContain("changed");
  expect((await rowOf("is_return"))?.textContent).toContain("removed");
  expect(shown.getByRole("button", { name: "Discard" })).toBeDefined();
  const publish = shown.getByRole("button", { name: "Publish" });
  await waitFor(() => {
    expect(publish.hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(shown.getByRole("button", { name: "changes" }));
  const file = await screen.findByRole("figure");
  expect(within(file).getByText("transform/models/marts/shopify/fct_sales.sql")).toBeDefined();
  expect(within(file).getByText(/orders\.discount_code,/).textContent).toContain("added: ");
});
