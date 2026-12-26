// The Data page, drawn from Acme's made-up cubes and rows through a fake API
// (stories/sample-data.ts), as Sam sees them.
import type { ListedCube } from "@dipper/core/browser";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PageChatProvider } from "../../page-chat.ts";
import { failing, never } from "../../../../test/client/fake-api.ts";
import {
  BIG_ORDERS_SEGMENT_PREVIEW,
  CUBE_DRAFTS,
  DISCOUNT_CODE_KEPT,
  ORDERS_ACCESS_PREVIEW,
  ORDERS_EDIT_PREVIEW,
  ORDERS_REVIEW_PREVIEW,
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
  drafts: ["dimension", "segment", "cube.review", "cube.edit", "cube.access"] as const,
  api: sampleApi({
    listKeptDrafts: async (kind) => Promise.resolve(CUBE_DRAFTS[kind] ?? []),
    previewSegmentDraft: async () => Promise.resolve(BIG_ORDERS_SEGMENT_PREVIEW),
    getDimensionDraft: async () => Promise.resolve(DISCOUNT_CODE_KEPT),
    previewCubeAccessDraft: async () => Promise.resolve(ORDERS_ACCESS_PREVIEW),
    previewCubeEditDraft: async () => Promise.resolve(ORDERS_EDIT_PREVIEW),
    previewCubeReviewDraft: async () => Promise.resolve(ORDERS_REVIEW_PREVIEW),
    keptDraftSummary: async () => Promise.resolve({ summary: null, details: null }),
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

/** A cube file edit shows the numbers, why some are missing, and the YAML changes. */
export const EditDraft: Story = {
  args: withDrafts,
  play: async (context) => {
    await opening(/Edit of/)(context);
    const canvas = within(context.canvasElement);
    await canvas.findByText("Without numbers");
    await canvas.findByText("model/cubes/orders.yml");
  },
};

/** A review of the cube's columns open: what is personal data, and how many rows have a value. */
export const ReviewDraft: Story = { args: withDrafts, play: opening(/Column review/) };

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

/** A cube as a real model writes it, with a long description and a metric calculated from others. */
const WORDY: ListedCube = {
  ...ORDERS,
  columns: [
    ...ORDERS.columns,
    {
      name: "orders.net_revenue",
      kind: "metric",
      title: "Net revenue",
      description:
        "Gross product sales less product discounts and total refunds recorded to date, plus shipping charged as placed after shipping discounts. Includes cancelled non-test orders and does not add tax collected. Refunds are attributed to the original order date and are not split by component.",
      type: "number",
      calculation: {
        aggregation: "number",
        sql: "{gross_sales} - {discounts} - COALESCE({refunded_amount}, 0) + COALESCE({shipping_charged}, 0)",
      },
    },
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
