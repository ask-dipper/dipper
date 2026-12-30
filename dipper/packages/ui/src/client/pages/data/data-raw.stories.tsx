// The Data page's Raw tables layer, drawn from made-up tables through a fake API
// (stories/sample-raw.ts), as a developer sees it.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { failing, never } from "../../../../test/client/fake-api.ts";
import { sampleRaw } from "../../../../stories/sample-raw.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { RawPage } from "./data-raw.tsx";

const api = (commands: Partial<ReturnType<typeof sampleRaw>> = {}): ReturnType<typeof sampleApi> =>
  sampleApi({ ...sampleRaw(), ...commands });

const meta = {
  title: "Pages/Data/Raw",
  component: RawPage,
  parameters: { layout: "fullscreen" },
  args: { api: api(), load: "shopify_orders_dlt_load" },
  render: (args) => (
    <div className="min-h-screen bg-background">
      <RawPage {...args} />
    </div>
  ),
} satisfies Meta<typeof RawPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** A load's first table, with its first rows as the tool sent them. */
export const Rows: Story = {};

/** A table the load made and hasn't filled. */
export const NoRows: Story = { args: { table: "ORDERS__LINE_ITEMS" } };

/** The tables while the warehouse lists them. */
export const Loading: Story = { args: { api: api({ lookAtRaw: never }) } };

/** The warehouse couldn't be read. */
export const Failed: Story = {
  args: {
    api: api({
      lookAtRaw: failing("Cube couldn't read the raw tables. Cube didn't answer within 2 minutes."),
    }),
  },
};

/** Nothing here loads data, so there are no raw tables to show. */
export const NotSetUp: Story = {
  args: {
    api: api({
      listLoads: failing("Loads aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up"),
    }),
  },
};

/** A load that is switched on and has written nothing yet. */
export const NothingLoaded: Story = { args: { load: "klaviyo_load" } };

/** A link to a table the load didn't write. */
export const NoSuchTable: Story = { args: { table: "REFUNDS" } };
