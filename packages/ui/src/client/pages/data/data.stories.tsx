// The Data page, drawn from Acme's made-up cubes and rows through a fake API
// (stories/sample-data.ts), as Sam sees them.
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PageChatProvider } from "../../page-chat.ts";
import { CALENDAR, failing, never } from "../../../../test/client/fake-api.ts";
import {
  BIG_ORDERS_SEGMENT_PREVIEW,
  CUBE_DRAFTS,
  DISCOUNT_CODE_KEPT,
  ORDERS_ACCESS_PREVIEW,
  ORDERS_EDIT_PREVIEW,
} from "../../../../stories/sample-cube-drafts.ts";
import { ACME_CUBES, ORDERS } from "../../../../stories/sample-data.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { DataPage } from "./data.tsx";

const meta = {
  title: "Pages/Data",
  component: DataPage,
  parameters: { layout: "fullscreen" },
  args: { api: sampleApi() },
  render: (args) => (
    <div className="min-h-screen bg-background">
      <DataPage {...args} />
    </div>
  ),
} satisfies Meta<typeof DataPage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** A cube's newest rows, with the columns for other groups counted. */
export const Rows: Story = {};

/** Orders' drafts as a developer sees them: a new dimension, a changed segment, and who sees it. */
const withDrafts = {
  drafts: ["dimension", "segment", "cube.edit", "cube.access"] as const,
  api: sampleApi({
    listKeptDrafts: async (kind) => Promise.resolve(CUBE_DRAFTS[kind] ?? []),
    previewSegmentDraft: async () => Promise.resolve(BIG_ORDERS_SEGMENT_PREVIEW),
    getDimensionDraft: async () => Promise.resolve(DISCOUNT_CODE_KEPT),
    previewCubeAccessDraft: async () => Promise.resolve(ORDERS_ACCESS_PREVIEW),
    previewCubeEditDraft: async () => Promise.resolve(ORDERS_EDIT_PREVIEW),
    keptDraftSummary: async () => Promise.resolve(null),
    calendar: async () => Promise.resolve(CALENDAR),
  }),
};

/** A cube's drafts listed above its rows. */
export const WithDrafts: Story = { args: withDrafts };

/** Opens the draft whose line names it, beside the rows. */
const opening = (name: RegExp): NonNullable<Story["play"]> =>
  async function play({ canvasElement }) {
    const drafts = await within(canvasElement).findByRole("list", { name: "Drafts" });
    await userEvent.click(await within(drafts).findByRole("button", { name }));
  };

/** A segment's draft open: the rows it keeps against every row. */
export const SegmentDraft: Story = { args: withDrafts, play: opening(/Big orders/) };

/** A dimension's draft open: what it reads and who sees it. */
export const DimensionDraft: Story = { args: withDrafts, play: opening(/Discount code/) };

/** The draft of who sees the cube open: each field now and after, and what stops showing. */
export const AccessDraft: Story = { args: withDrafts, play: opening(/Who sees it/) };

/** A long list of dimension drafts and a long preview open beside the cube's rows. */
export const ManyDrafts: Story = {
  args: {
    drafts: withDrafts.drafts,
    api: {
      ...withDrafts.api,
      listKeptDrafts: async (kind) => {
        const listed = CUBE_DRAFTS[kind] ?? [];
        if (kind !== "dimension") {
          return Promise.resolve(listed);
        }
        return Promise.resolve([
          ...listed,
          ...Array.from({ length: 25 }, (_, i) => ({
            kind,
            name: `orders.field_${String(i + 1)}`,
            title: `Field ${String(i + 1)}`,
            by: DISCOUNT_CODE_KEPT.by,
            at: DISCOUNT_CODE_KEPT.at,
            version: 1,
          })),
        ]);
      },
      previewCubeAccessDraft: async () =>
        Promise.resolve({
          ...ORDERS_ACCESS_PREVIEW,
          members: Array.from({ length: 30 }, (_, i) => ({
            name: `orders.field_${String(i + 1)}`,
            title: `Order field ${String(i + 1)}`,
            before: ["sales", "marketing"],
            after: ["sales", "finance"],
          })),
        }),
    },
  },
  play: async (context) => {
    await opening(/Who sees it/)(context);
    await within(context.canvasElement).findByText("Order field 30");
  },
};

/** The rows and the metrics while they load. */
export const Loading: Story = { args: { api: sampleApi({ runQuery: never }) } };

/** Cube didn't answer, and the cubes and columns still open from the heading. */
export const RowsFailed: Story = {
  args: { api: sampleApi({ runQuery: failing("Cube didn't answer within 2 minutes.") }) },
};

/** A link to a cube that isn't there, or that only other groups can query. */
export const NoSuchCube: Story = { args: { cube: "payroll" } };

/** Someone whose groups can query no cube. */
export const NoCubes: Story = {
  args: {
    api: sampleApi({ listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 3 }) }),
  },
};

const withEmptyChat: Decorator = (Story) => (
  <PageChatProvider value={{ conversations: [], ask: () => undefined, open: () => undefined }}>
    <Story />
  </PageChatProvider>
);

/** An empty workspace as a developer sees it, with chat available. */
export const DefineANumber: Story = {
  args: {
    layers: true,
    api: sampleApi({ listCubes: async () => Promise.resolve({ cubes: [], restrictedCubes: 0 }) }),
  },
  decorators: [withEmptyChat],
};

interface Wordy {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly sql: string;
  readonly calculated?: boolean;
}

const metric = ({ name, title, description, sql, calculated = false }: Wordy) =>
  ({
    name: `orders.${name}`,
    kind: "metric",
    title,
    description,
    type: "number",
    calculation: { aggregation: calculated ? "number" : "sum", sql },
  }) as const;

/** A cube as a real model writes it: long descriptions, and metrics calculated from others. */
const WORDY = {
  ...ORDERS,
  columns: [
    ...ORDERS.columns,
    metric({
      name: "gross_sales",
      title: "Gross sales",
      description: "Product prices times quantities as placed, before discounts, shipping and tax.",
      sql: "gross_sales_amount",
    }),
    metric({
      name: "discounts",
      title: "Discounts",
      description: "Discounts on products as placed, as a positive number.",
      sql: "-discounts_amount",
    }),
    metric({
      name: "net_revenue",
      title: "Net revenue",
      description:
        "Gross product sales less product discounts and total refunds recorded to date, plus shipping charged as placed after shipping discounts. Includes cancelled non-test orders and does not add tax collected. Refunds are attributed to the original order date and are not split by component.",
      sql: "{gross_sales} - {discounts} - COALESCE({refunded_amount}, 0) + COALESCE({shipping_charged}, 0)",
      calculated: true,
    }),
    metric({
      name: "average_order_value",
      title: "Average order value",
      description:
        "Net revenue per non-cancelled, non-test order: product sales after discounts, less total refunds to date, plus shipping charged at placement. Excludes cancelled orders from both dollars and order count.",
      sql: "SUM(CASE WHEN NOT is_cancelled THEN net_sales_amount - COALESCE(refunded_amount, 0) + COALESCE(shipping_amount, 0) END) / NULLIF(COUNT(CASE WHEN NOT is_cancelled THEN 1 END), 0)",
      calculated: true,
    }),
  ],
};

/** The Columns list has to hold a model like this one without becoming a wall of words. */
export const WordyColumns: Story = {
  args: {
    api: sampleApi({
      listCubes: async () => Promise.resolve({ ...ACME_CUBES, cubes: [WORDY] }),
    }),
  },
};
