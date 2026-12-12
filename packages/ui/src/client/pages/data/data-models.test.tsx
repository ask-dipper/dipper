import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";
import type { Api } from "../../api.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import { ACME_CUBES } from "../../../../stories/sample-data.ts";
import { SAMPLE_LINEAGE } from "../../../../stories/sample-lineage.ts";
import { sampleModels } from "../../../../stories/sample-models.ts";
import { appRoutes } from "../../routes.tsx";
import { matchRoute } from "../../navigation/router.tsx";
import { sampleSession } from "../../../../stories/sample.ts";
import { DataPage } from "./data.tsx";
import { ModelsPage } from "./data-models.tsx";

const acme = (commands: Partial<Api> = {}): Api =>
  fakeApi({ listCubes: async () => Promise.resolve(ACME_CUBES), ...sampleModels(), ...commands });

test("a Developer can retry cleanup from Models without reopening the removed model", async () => {
  const cleanupModel = vi.fn(async () =>
    Promise.resolve({
      model: "fct_old_orders",
      drop: { id: "cleanup-42", status: "queued" as const },
    }),
  );
  const finished = Promise.withResolvers<Awaited<ReturnType<Api["getRun"]>>>();
  let remains = true;
  render(
    <ModelsPage
      api={acme({
        cleanupModel,
        getRun: async () => finished.promise,
        listModelCleanup: async () => Promise.resolve(remains ? ["fct_old_orders"] : []),
      })}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Clean up removed model…" }));
  const dialog = await screen.findByRole("dialog");
  const submit = within(dialog).getByRole("button", { name: "Delete table" });
  expect(submit).toHaveProperty("disabled", true);
  const picker = within(dialog).getByRole("button", { name: /Model name.*Choose a model/ });
  fireEvent.keyDown(picker, { key: "ArrowDown" });
  const menu = await screen.findByRole("menu");
  fireEvent.click(within(menu).getByRole("menuitemradio", { name: "fct_old_orders" }));
  expect(within(dialog).getByRole("button", { name: /Model name.*fct_old_orders/ })).toBeDefined();
  expect(submit).toHaveProperty("disabled", false);
  expect(cleanupModel).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => {
    expect(cleanupModel).toHaveBeenCalledWith("fct_old_orders");
  });
  expect(await screen.findByText(/cleanup-42/)).toBeDefined();
  remains = false;
  finished.resolve({
    id: "cleanup-42",
    job: "dbt_model_drop",
    status: "succeeded",
    queuedAt: "2026-11-18T00:00:00.000Z",
  });
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Clean up removed model…" })).toBeNull();
  });
});

test("the cleanup button stays hidden when no removed model has a leftover table", async () => {
  const listModelCleanup = vi.fn(async () => Promise.resolve([]));
  render(<ModelsPage api={acme({ listModelCleanup })} />);
  await waitFor(() => {
    expect(listModelCleanup).toHaveBeenCalled();
  });
  expect(screen.queryByRole("button", { name: "Clean up removed model…" })).toBeNull();
});

// The SQL tab colors its code in pieces, so the whole file is the code block's text.
const code = async (sql: string) =>
  screen.findByText(
    (_content, element) => element?.tagName === "CODE" && element.textContent === sql,
  );

test("opens on the first model, and says so when dbt describes no column", async () => {
  render(<ModelsPage api={acme()} />);
  expect(await screen.findByRole("heading", { level: 1, name: "dim_customers" })).toBeDefined();
  expect(await screen.findByText(/dbt doesn’t describe this model’s columns yet/u)).toBeDefined();
  expect(screen.getByText("One row per customer who has placed an order.")).toBeDefined();
});

const heads = (table: HTMLElement) =>
  within(table)
    .getAllByRole("columnheader")
    .map((head) => head.textContent);

/** A row's check pills, in order. */
const pills = (row: HTMLElement | undefined) =>
  row === undefined
    ? []
    : within(row)
        .queryAllByRole("listitem")
        .map((pill) => pill.textContent);

test("shows a model's columns with their types under their names, meanings, and checks as pills", async () => {
  render(<ModelsPage api={acme()} model="fct_sales" />);
  const table = await screen.findByRole("table");
  expect(heads(table)).toEqual(["Column", "What it holds", "Checks"]);
  const [, first, second, , email, , last] = within(table).getAllByRole("row");
  const name = first === undefined ? undefined : within(first).getByRole("rowheader");
  expect(name === undefined ? null : within(name).getByText("varchar")).toBeDefined();
  expect(name?.textContent).toBe("sale_idvarchar");
  expect(first === undefined ? [] : within(first).getAllByRole("cell")[0]?.textContent).toBe(
    "One sale or return line of an order.",
  );
  expect(pills(first)).toEqual(["Unique", "Never empty"]);
  expect(pills(second)).toEqual(["Never empty", "Found in fct_orders.order_id"]);
  expect(pills(email)).toEqual(["Personal data"]);
  expect(pills(last)).toEqual([]);
  expect(screen.queryByText(/every column/u)).toBeNull();
  const tab = screen.getByRole("button", { name: "columns · 6" });
  expect(tab.getAttribute("aria-pressed")).toBe("true");
});

test("says a check every column shares once, above the table, and each column's own beside it", async () => {
  const { getModel } = sampleModels();
  const allNeverEmpty: Api["getModel"] = async (name) => {
    const model = await getModel(name);
    return { ...model, columns: model.columns.map((column) => ({ ...column, notNull: true })) };
  };
  render(<ModelsPage api={acme({ getModel: allNeverEmpty })} model="fct_sales" />);
  const table = await screen.findByRole("table");
  expect(screen.getByText("dbt checks that every column is never empty.")).toBeDefined();
  expect(heads(table)).toEqual(["Column", "What it holds", "Also checks"]);
  const [, first, , , email, , last] = within(table).getAllByRole("row");
  expect(pills(first)).toEqual(["Unique"]);
  expect(pills(email)).toEqual(["Personal data"]);
  expect(pills(last)).toEqual([]);
});

test("says what a model is built from and used by, folding a long list behind a count", async () => {
  render(<ModelsPage api={acme()} model="fct_sales" />);
  const built = (await screen.findByText("Built from")).nextElementSibling;
  expect(
    built instanceof HTMLElement
      ? within(built)
          .getAllByRole("link")
          .map((link) => link.textContent)
      : [],
  ).toEqual([
    "stg_shopify_costs__sale_costs",
    "stg_shopify_orders__agreement_sales",
    "stg_shopify_orders__agreements",
  ]);
  expect(screen.getByRole("link", { name: "fct_orders" }).getAttribute("href")).toBe(
    "/data/models/fct_orders",
  );
  for (const name of ["sales cube", "margins cube"]) {
    expect(screen.getByText(name)).toBeDefined();
    expect(screen.queryByRole("link", { name })).toBeNull();
  }
  const first = screen.getByRole("link", { name: "stg_shopify_costs__sale_costs" });
  expect(first.getAttribute("href")).toBe("/data/staging/stg_shopify_costs__sale_costs");
  fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
  const rest = await screen.findByRole("dialog", { name: "Built from, the rest" });
  expect(within(rest).getAllByRole("link")).toHaveLength(2);
});

test("links a cube the person can open by its title", async () => {
  render(<ModelsPage api={acme()} model="fct_orders" />);
  const cube = await screen.findByRole("link", { name: "Orders cube" });
  expect(cube.getAttribute("href")).toBe("/data/orders");
  expect(screen.getByRole("link", { name: "fct_sales" }).getAttribute("href")).toBe(
    "/data/models/fct_sales",
  );
  expect(
    screen.getByRole("link", { name: "stg_shopify_orders__orders" }).getAttribute("href"),
  ).toBe("/data/staging/stg_shopify_orders__orders");
});

test("shows a cleaned table's columns from Pipelines, and the models that read it", async () => {
  render(<ModelsPage api={acme()} layer="staging" model="stg_shopify_orders__orders" />);
  const table = await screen.findByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(7);
  // Pipelines publishes names and types only, so the types sit under the names and nothing else
  // has a column.
  expect(heads(table)).toEqual(["Column"]);
  expect(screen.getByText(/^Shopify orders data, cleaned up after each load/u)).toBeDefined();
  expect(screen.queryByText("Built from")).toBeNull();
  for (const name of ["fct_orders", "fct_sales"]) {
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(`/data/models/${name}`);
  }
});

const headings = (list: HTMLElement) =>
  within(list)
    .getAllByRole("heading", { level: 2 })
    .map((h) => h.textContent);

test("lists only the client's marts under Models", async () => {
  render(<ModelsPage api={acme()} model="fct_sales" />);
  const heading = await screen.findByRole("heading", { level: 1, name: "fct_sales" });
  fireEvent.click(within(heading).getByRole("button"));
  const list = await screen.findByRole("navigation", { name: "Models" });
  expect(headings(list)).toEqual(["Built for your workspace"]);
  const current = within(list).getByRole("link", { current: "page" });
  expect(current.textContent).toBe("fct_sales6");
  const search = within(list).getByRole("searchbox");
  fireEvent.change(search, { target: { value: " CANCELLED Orders " } });
  expect(within(list).getByRole("link").getAttribute("href")).toBe("/data/models/fct_orders");
  fireEvent.change(search, { target: { value: "refund" } });
  expect(within(list).queryAllByRole("link")).toEqual([]);
});

test("lists staging and intermediate models before sources that load or feed a model", async () => {
  const staging = {
    name: "stg_wholesale__orders",
    file: "transform/models/staging/stg_wholesale__orders.sql",
    layer: "staging" as const,
    columns: 0,
    cubes: [],
    models: [],
    sources: [],
    readBy: [],
  };
  const samples = sampleModels();
  const listModels: Api["listModels"] = async () => [
    ...(await samples.listModels()),
    {
      ...staging,
      name: "int_wholesale",
      layer: "intermediate",
      file: "transform/models/intermediate/int_wholesale.sql",
    },
    staging,
  ];
  const listCleanedTables: Api["listCleanedTables"] = async () => {
    const cleaned = await samples.listCleanedTables();
    // Shopify costs is off but fct_sales still reads it. Nothing reads Klaviyo.
    return {
      ...cleaned,
      sources: cleaned.sources.map((source) => ({
        ...source,
        added: source.source === "shopify_orders",
      })),
    };
  };
  render(<ModelsPage api={acme({ listModels, listCleanedTables })} layer="staging" />);
  const heading = await screen.findByRole("heading", { level: 1, name: "stg_wholesale__orders" });
  expect(
    within(screen.getByRole("navigation", { name: "Layers of data" })).getByRole("link", {
      current: "page",
    }).textContent,
  ).toBe("Staging");
  fireEvent.click(within(heading).getByRole("button"));
  const list = await screen.findByRole("navigation", { name: "Staging tables" });
  expect(headings(list)).toEqual([
    "Built for your workspace",
    "Intermediate",
    "Shopify costs",
    "Shopify orders",
  ]);
  expect(
    within(list)
      .getByRole("link", { name: /int_wholesale/ })
      .getAttribute("href"),
  ).toBe("/data/staging/int_wholesale");
  fireEvent.change(within(list).getByRole("searchbox"), { target: { value: "refund" } });
  expect(
    within(list)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual(["/data/staging/stg_shopify_orders__refunds"]);
});

const tabs = async () =>
  within(await screen.findByRole("navigation", { name: "Layers of data" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

test("leaves a layer out of the row once it lists nothing, unless the person is on it", async () => {
  const api = acme({
    listModels: async () => Promise.resolve([]),
    listCleanedTables: failing("Sources aren't set up here.", "not_set_up"),
    runQuery: failing("Cube didn't answer."),
  });
  const { unmount } = render(<DataPage api={api} layers />);
  await waitFor(async () => {
    expect(await tabs()).toEqual(["Cubes", "Raw tables"]);
  });
  unmount();
  render(<ModelsPage api={api} layer="staging" />);
  expect(await screen.findByText(/Nothing is staged yet/u)).toBeDefined();
  expect(await tabs()).toEqual(["Cubes", "Staging", "Raw tables"]);
});

test("shows every layer while the models load or where they can't be read", async () => {
  const api = acme({ listModels: failing("No dbt project."), runQuery: failing("No Cube.") });
  render(<DataPage api={api} layers />);
  await screen.findByRole("heading", { level: 1, name: "Orders" });
  expect(await tabs()).toEqual(["Cubes", "Models", "Staging", "Raw tables"]);
});

test("a mart's address doesn't open on Staging", async () => {
  render(<ModelsPage api={acme()} layer="staging" model="fct_sales" />);
  expect(await screen.findByText(/This model may not exist/u)).toBeDefined();
});

test("still lists the client's models where Pipelines publishes no tables", async () => {
  const api = acme({ listCleanedTables: failing("Sources aren't set up here.", "not_set_up") });
  render(<ModelsPage api={api} model="fct_orders" />);
  expect(await screen.findByRole("heading", { level: 1, name: "fct_orders" })).toBeDefined();
  expect(screen.getByText("stg_shopify_orders__orders")).toBeDefined();
  expect(screen.queryByRole("link", { name: "stg_shopify_orders__orders" })).toBeNull();
});

test("a link to a model that isn't there says so", async () => {
  render(<ModelsPage api={acme()} model="fct_payroll" />);
  expect(await screen.findByText(/This model may not exist/u)).toBeDefined();
});

test("the row of layers shows above the cubes only when asked for", async () => {
  const api = acme({ runQuery: failing("Cube didn't answer.") });
  const { unmount } = render(<DataPage api={api} layers />);
  const layers = await screen.findByRole("navigation", { name: "Layers of data" });
  expect(within(layers).getByRole("link", { current: "page" }).textContent).toBe("Cubes");
  expect(within(layers).getByRole("link", { name: "Models" }).getAttribute("href")).toBe(
    "/data/models",
  );
  unmount();
  render(<DataPage api={api} />);
  await screen.findByRole("heading", { level: 1, name: "Orders" });
  expect(screen.queryByRole("navigation", { name: "Layers of data" })).toBeNull();
});

test.each([
  [{ role: "developer", admin: false }, true],
  [{ role: "viewer", admin: true }, false],
  [{ role: "editor", admin: false }, false],
] as const)("the models are there only for developers: %o", (who, there) => {
  const routes = appRoutes({ ...sampleSession(), ...who });
  const models = matchRoute(routes, "/data/models");
  // For an admin who isn't a developer the address reads as a cube named models, which isn't there.
  expect(models?.route.path === "/data/models").toBe(there);
  expect(matchRoute(routes, "/data/models/fct_orders") !== undefined).toBe(there);
  expect(matchRoute(routes, "/data/staging")?.route.path === "/data/staging").toBe(there);
  expect(matchRoute(routes, "/data/staging/stg_orders") !== undefined).toBe(there);
});

test("reads a model's rows only when Rows is chosen", async () => {
  const getModelRows = vi.fn(sampleModels().getModelRows);
  render(<ModelsPage api={acme({ getModelRows })} model="fct_sales" />);
  await screen.findByRole("button", { name: "columns · 6" });
  expect(getModelRows).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "rows" }));
  expect(await screen.findByText("s-90412")).toBeDefined();
  expect(getModelRows).toHaveBeenCalledWith("fct_sales");
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(4);
});

test("says why a model's rows couldn't be read", async () => {
  const api = acme({
    getModelRows: failing(
      "The warehouse has no table named fct_sales yet. dbt builds it on its next run.",
    ),
  });
  render(<ModelsPage api={api} model="fct_sales" />);
  fireEvent.click(await screen.findByRole("button", { name: "rows" }));
  expect(await screen.findByText(/dbt builds it on its next run/u)).toBeDefined();
});

test("keeps the layers row while the models load", () => {
  render(<ModelsPage api={acme({ listModels: async () => new Promise(() => undefined) })} />);
  expect(screen.getByRole("status")).toBeDefined();
  expect(screen.getByRole("navigation", { name: "Layers of data" })).toBeDefined();
});

test("loads only the selected model's SQL on demand, without reading rows", async () => {
  const sql = "select * from {{ ref('stg_shipments') }}";
  const getModelSql = vi.fn(async () =>
    Promise.resolve({ file: "transform/models/marts/fct_sales.sql", sql }),
  );
  const getModelRows = vi.fn(sampleModels().getModelRows);
  render(<ModelsPage api={acme({ getModelSql, getModelRows })} model="fct_sales" />);
  const tab = await screen.findByRole("button", { name: "SQL" });
  expect(getModelSql).not.toHaveBeenCalled();
  fireEvent.click(tab);
  expect(await code(sql)).toBeDefined();
  expect(screen.getByText("transform/models/marts/fct_sales.sql")).toBeDefined();
  expect(getModelSql).toHaveBeenCalledWith("fct_sales");
  expect(getModelRows).not.toHaveBeenCalled();
});

test("shows why a Pipelines staging table has no SQL here", async () => {
  const getModelSql = vi.fn(async () => Promise.resolve(null));
  render(
    <ModelsPage api={acme({ getModelSql })} layer="staging" model="stg_shopify_orders__orders" />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "SQL" }));
  expect(await screen.findByText(/Pipelines manages this staging table/u)).toBeDefined();
  expect(getModelSql).not.toHaveBeenCalled();
});

test("reads a workspace staging model's authored SQL", async () => {
  const sql = "select * from {{ source('shipping', 'shipments') }}";
  const listed = {
    name: "stg_shipments",
    file: "transform/models/staging/stg_shipments.sql",
    layer: "staging" as const,
    columns: 0,
    cubes: [],
    models: [],
    sources: [],
    readBy: [],
  };
  const getModelSql = vi.fn(async () => Promise.resolve({ file: listed.file, sql }));
  const api = acme({ listModels: async () => Promise.resolve([listed]), getModelSql });
  render(<ModelsPage api={api} layer="staging" model={listed.name} />);
  fireEvent.click(await screen.findByRole("button", { name: "SQL" }));
  expect(await code(sql)).toBeDefined();
  expect(getModelSql).toHaveBeenCalledWith("stg_shipments");
});

test("keeps a model's rows and SQL once read, as the person moves between the views", async () => {
  const sql = "select * from {{ ref('stg_shipments') }}";
  const getModelSql = vi.fn(async () =>
    Promise.resolve({ file: "transform/models/marts/fct_sales.sql", sql }),
  );
  const getModelRows = vi.fn(sampleModels().getModelRows);
  render(<ModelsPage api={acme({ getModelSql, getModelRows })} model="fct_sales" />);
  const view = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name }));
  };
  await view("rows");
  await screen.findByText("s-90412");
  await view("SQL");
  expect(await code(sql)).toBeDefined();
  await view("columns · 6");
  await view("rows");
  expect(screen.getByText("s-90412")).toBeDefined();
  await view("SQL");
  expect(await code(sql)).toBeDefined();
  expect(getModelRows).toHaveBeenCalledOnce();
  expect(getModelSql).toHaveBeenCalledOnce();
});

test("reads another model's rows only once its Rows view opens", async () => {
  const getModelRows = vi.fn(sampleModels().getModelRows);
  const api = acme({ getModelRows });
  const { rerender } = render(<ModelsPage api={api} model="fct_sales" />);
  fireEvent.click(await screen.findByRole("button", { name: "rows" }));
  await screen.findByText("s-90412");
  fireEvent.click(screen.getByRole("button", { name: "columns · 6" }));
  rerender(<ModelsPage api={api} model="fct_orders" />);
  await screen.findByRole("heading", { name: "fct_orders" });
  expect(getModelRows.mock.calls).toEqual([["fct_sales"]]);
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

test("switches a model card to lineage, hides inline lineage, and keeps rows and SQL unread", async () => {
  const getModelRows = vi.fn(sampleModels().getModelRows);
  const getModelSql = vi.fn(async () => Promise.resolve({ file: "x.sql", sql: "select 1" }));
  const getLineage = vi.fn(async () => Promise.resolve(SAMPLE_LINEAGE));
  render(<ModelsPage api={acme({ getModelRows, getModelSql, getLineage })} model="fct_sales" />);
  await screen.findByText("Built from");
  fireEvent.click(screen.getByRole("button", { name: "lineage" }));
  expect(await screen.findByRole("region", { name: "Cubes" })).toBeDefined();
  expect(screen.queryByText("Built from")).toBeNull();
  expect(window.location.search).toBe("?view=lineage");
  expect(getModelRows).not.toHaveBeenCalled();
  expect(getModelSql).not.toHaveBeenCalled();
});
