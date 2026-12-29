// The Data page's Models layer, drawn from Acme's made-up dbt models through a fake API
// (stories/sample-models.ts), as a developer sees it.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { failing, never } from "../../../../test/client/fake-api.ts";
import { SALES_PREVIEW, sampleModelDrafts } from "../../../../stories/sample-model-drafts.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ModelsPage } from "./data-models.tsx";

const meta = {
  title: "Pages/Data/Models",
  component: ModelsPage,
  parameters: { layout: "fullscreen" },
  args: { api: sampleApi(), model: "fct_sales" },
  render: (args) => (
    <div className="min-h-screen bg-background">
      <ModelsPage {...args} />
    </div>
  ),
} satisfies Meta<typeof ModelsPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** One of the client's own models: what feeds it, what reads it, and its columns as dbt says. */
export const Model: Story = {};

/** The confirmation before deleting the warehouse table a removed model left behind. */
export const CleanupRemovedModel: Story = {
  args: {
    api: sampleApi({
      listModelCleanup: async () => Promise.resolve(["fct_old_orders", "stg_old_returns"]),
    }),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "Clean up a removed table…" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    const dialog = await body.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Table name.*Choose a table/ }),
    );
    await userEvent.click(await body.findByRole("menuitemradio", { name: "fct_old_orders" }));
  },
};

/** The SQL file that dbt runs, including its refs, beside Columns and Rows. */
export const Sql: Story = {
  args: {
    api: sampleApi({
      getModelSql: async () =>
        Promise.resolve({
          file: "transform/models/marts/shopify/fct_sales.sql",
          sql: [
            "-- One row for each sale, with its net amount.",
            "{{ config(materialized='table') }}",
            "select",
            "  sale_id,",
            "  coalesce(net_sales, 0) as net_sales,",
            "  case when channel = 'web' then 'Online' else 'Store' end as channel_group",
            "from {{ ref('stg_shopify_sales') }}",
            "where net_sales > 0.5",
            "",
          ].join("\n"),
        }),
    }),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "How it’s made" }),
    );
  },
};

/** A table Dipper Connectors cleans for a source, with the columns Dipper Connectors publishes. */
export const CleanedTable: Story = {
  args: { layer: "staging", model: "stg_shopify_orders__orders" },
};

/** A model with a SQL file and no YAML, so dbt describes no column. */
export const NotDescribed: Story = { args: { model: "fct_returns" } };

/** The columns while they load. */
export const Loading: Story = { args: { api: sampleApi({ getModel: never }) } };

/** The dbt project's files couldn't be read. */
export const ColumnsFailed: Story = {
  args: {
    api: sampleApi({
      getModel: failing(
        "transform/models/marts/_marts.yml has problems, so Dipper can't read the marts.",
      ),
    }),
  },
};

/** A model with a draft whose check passed: its columns marked against the published model. */
export const WithDraft: Story = { args: { api: sampleApi(sampleModelDrafts()) } };

/** The picker open on another model: the one with a draft carries an amber dot before its count. */
export const PickerWithDraft: Story = {
  args: { api: sampleApi(sampleModelDrafts()), model: "fct_returns" },
  play: async ({ canvasElement }) => {
    const heading = await within(canvasElement).findByRole("heading", {
      level: 1,
      name: "fct_returns",
    });
    await userEvent.click(within(heading).getByRole("button"));
    await within(canvasElement.ownerDocument.body).findByRole("img", { name: "Draft" });
  },
};

/** The draft's SQL as publishing would change it. */
export const DraftChanges: Story = {
  args: { api: sampleApi(sampleModelDrafts()) },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Changes" }));
  },
};

/** A publish confirmation with a long list of readers affected by the draft. */
export const LongPublishSummary: Story = {
  args: {
    api: sampleApi(
      sampleModelDrafts({
        keptDraftSummary: async () =>
          Promise.resolve({
            summary: `This change affects ${Array.from({ length: 100 }, (_, i) => `sales report ${String(i + 1)}`).join(", ")}.`,
            details: null,
          }),
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const publish = await within(canvasElement).findByRole("button", { name: "Publish" });
    await userEvent.click(publish);
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("dialog");
    await within(dialog).findByText(/sales report 100/);
  },
};

/** A draft whose check failed at Dipper Connectors' model checks, so it can't be published. */
export const DraftCheckFailed: Story = {
  args: {
    api: sampleApi(
      sampleModelDrafts({
        previewModelDraft: async () =>
          Promise.resolve({
            ...SALES_PREVIEW,
            check: {
              run: { id: "run-42", status: "failed" },
              version: 3,
              current: true,
              failed: 1,
              step: "rules",
              problems: [
                {
                  rule: "column_declarations",
                  node: "model.acme.fct_sales",
                  message: "discount_code needs a description of what it holds.",
                },
              ],
              nodes: [],
            },
          }),
      }),
    ),
  },
};

/** A link to a model that isn't there. */
export const NoSuchModel: Story = { args: { model: "fct_payroll" } };

/** A dbt project with no models yet. */
export const NoModels: Story = {
  args: {
    model: undefined,
    api: sampleApi({
      listModels: async () => Promise.resolve([]),
      listCleanedTables: failing("Sources aren't set up here.", "not_set_up"),
    }),
  },
};
