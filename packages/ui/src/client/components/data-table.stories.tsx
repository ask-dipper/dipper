import type { Meta, StoryObj } from "@storybook/react-vite";
import { BY_CHANNEL, CHANNEL, ORDERS, resultOf, REVENUE } from "../../../stories/sample.ts";
import { DataTable } from "./data-table.tsx";

const meta = {
  title: "Components/Data table",
  component: DataTable,
  decorators: [
    (Story) => (
      <div className="h-72 max-w-xl rounded-card bg-card p-4 shadow-card">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DataTable>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Channels: Story = { args: { result: BY_CHANNEL } };

/** Only the columns the component names, in its order. */
export const ChosenColumns: Story = {
  args: { result: BY_CHANNEL, columns: [REVENUE.name, CHANNEL.name] },
};

/** Cube's totals under the rows, which stay in view while the rows scroll. */
export const Totals: Story = {
  args: {
    result: { ...BY_CHANNEL, totals: { [REVENUE.name]: 328_400, "sales.returns": 11_556 } },
    totals: true,
  },
};

/** A column totalled from the rows, where the dataset has more rows than the table. */
export const TotalsOfSomeRows: Story = {
  args: {
    result: { ...BY_CHANNEL, totals: { [REVENUE.name]: 412_900, "sales.returns": 14_010 } },
    totals: { "sales.returns": "average" },
    partial: true,
  },
};

/** A bar under one column's numbers, and a heatmap on another. */
export const BarsAndHeat: Story = {
  args: {
    result: BY_CHANNEL,
    painted: {
      cells: { [REVENUE.name]: { show: "bar" }, "sales.returns": { heat: "sequential" } },
    },
  },
};

const VARIANCE = {
  name: "sales.variance",
  title: "Net variance",
  shortTitle: "Net variance",
  type: "number" as const,
  format: "currency",
};
const RETURN_DELTA = {
  name: "sales.return_delta",
  title: "Return rate Δ",
  shortTitle: "Return Δ",
  type: "number" as const,
  format: "percent",
  better: "lower" as const,
};

/** Positive, negative, zero, tiny non-zero, and empty cells with a zero axis. */
export const BarsDiverging: Story = {
  args: {
    result: resultOf(
      [CHANNEL, VARIANCE, RETURN_DELTA],
      [
        { [CHANNEL.name]: "Northeast", [VARIANCE.name]: 42_800, [RETURN_DELTA.name]: -0.048 },
        { [CHANNEL.name]: "Midwest", [VARIANCE.name]: 420, [RETURN_DELTA.name]: 0.002 },
        { [CHANNEL.name]: "Great Plains", [VARIANCE.name]: 0, [RETURN_DELTA.name]: 0 },
        { [CHANNEL.name]: "Southeast", [VARIANCE.name]: -2_150, [RETURN_DELTA.name]: 0.021 },
        { [CHANNEL.name]: "Southwest", [VARIANCE.name]: -39_100, [RETURN_DELTA.name]: 0.062 },
        { [CHANNEL.name]: "New Market", [VARIANCE.name]: null, [RETURN_DELTA.name]: null },
      ],
    ),
    painted: {
      cells: {
        [VARIANCE.name]: { show: "bar" },
        [RETURN_DELTA.name]: { show: "bar" },
      },
    },
  },
};

/** A row that meets a condition, and one cell that meets another. */
export const Highlights: Story = {
  args: {
    result: BY_CHANNEL,
    painted: {
      highlight: [
        { when: { field: "sales.returns", op: "equals", value: 0 }, color: "good" },
        {
          when: { field: "sales.returns", op: "gt", value: 5_000 },
          cell: "sales.returns",
          color: "bad",
        },
      ],
    },
  },
};

const IMAGE = {
  name: "products.image_url",
  title: "Products Image",
  shortTitle: "Image",
  type: "string" as const,
};
const PAGE = {
  name: "products.page_url",
  title: "Products Page",
  shortTitle: "Page",
  type: "string" as const,
};
const PRODUCT = {
  name: "products.title",
  title: "Products Title",
  shortTitle: "Product",
  type: "string" as const,
};
const RETURN_RATE = {
  name: "sales.return_rate",
  title: "Sales Return Rate",
  shortTitle: "Return Rate",
  type: "number" as const,
  format: "percent",
  better: "lower" as const,
};

const product = (title: string, revenue: number, rate: number) => {
  const slug = title.toLowerCase().replaceAll(" ", "-");
  return {
    [IMAGE.name]: `https://cdn.example.com/${slug}.jpg`,
    [PRODUCT.name]: title,
    [PAGE.name]: `https://example.com/products/${slug}`,
    [REVENUE.name]: revenue,
    [RETURN_RATE.name]: rate,
  };
};

/**
 * Everything a table can add: pictures and links, a bar, a diverging heat, a highlighted row, and
 * totals. The addresses are made up, so the pictures are blank unless something answers for them.
 */
export const Products: Story = {
  args: {
    result: {
      ...resultOf(
        [IMAGE, PRODUCT, PAGE, REVENUE, RETURN_RATE],
        [
          product("Heritage quilt", 84_200, 0.041),
          product("Linen throw", 61_750, 0.118),
          product("Wool blanket", 38_900, 0.079),
          product("Travel pillow", 12_300, 0.162),
        ],
      ),
      totals: { [REVENUE.name]: 328_400, [RETURN_RATE.name]: 0.083 },
    },
    columns: [IMAGE.name, PRODUCT.name, REVENUE.name, RETURN_RATE.name],
    totals: true,
    partial: true,
    painted: {
      cells: {
        [IMAGE.name]: { show: "image" },
        [PRODUCT.name]: { show: "link", href: PAGE.name },
        [REVENUE.name]: { show: "bar" },
        [RETURN_RATE.name]: { heat: "diverging", center: 0.08 },
      },
      highlight: [{ when: { field: REVENUE.name, op: "lt", value: 20_000 }, color: "warning" }],
    },
  },
};

export const NoRows: Story = { args: { result: resultOf(BY_CHANNEL.columns, []) } };

export const LongText: Story = {
  args: {
    result: resultOf(
      [CHANNEL, REVENUE],
      [
        {
          [CHANNEL.name]:
            "Wholesale partners in the north-east region, including seasonal pop-up stores",
          [REVENUE.name]: 1_328_400_250.75,
        },
        { [CHANNEL.name]: null, [REVENUE.name]: null },
      ],
    ),
  },
};

/** Enough rows to scroll. The table draws only the rows in view. */
export const ManyRows: Story = {
  args: {
    result: resultOf(
      [CHANNEL, REVENUE],
      Array.from({ length: 500 }, (_, index) => ({
        [CHANNEL.name]: `Store ${String(index + 1)}`,
        [REVENUE.name]: 1_000 + ((index * 7_919) % 9_000),
      })),
    ),
  },
};

const WORDS = ["Store", "Outlet", "Flagship", "Warehouse pop-up", "Airport concession stand"];

/**
 * Rows whose values differ a lot in length. The columns keep their widths while the table sorts
 * and scrolls, since they fit the widest value of every row, not of the rows in view.
 */
export const UnevenRows: Story = {
  args: {
    result: resultOf(
      [CHANNEL, REVENUE, ORDERS],
      Array.from({ length: 500 }, (_, index) => ({
        [CHANNEL.name]: `${WORDS[index % 5] ?? ""} ${"north ".repeat(index % 7)}${String(index + 1)}`,
        [REVENUE.name]: 10 ** (index % 9) + index / 7,
        [ORDERS.name]: (index * 7_919) % 100_000,
      })),
    ),
  },
};

const REVIEWS = [
  "Soft, warm, and big enough for two. It sheds a little in the first wash but settles after.",
  "Lovely color.",
  "Bought it as a gift and ended up keeping it. The weave is tighter than the photos suggest, and it drapes well over a sofa.",
  "Arrived late, but customer service sorted it out within a day.",
];

/**
 * A text column that wraps at a width of its own, as text does, so long reviews read in full and
 * the rows grow to fit (concept/apps.md#column-widths-and-wrapping). Drag a header's right edge to resize.
 */
export const WrappedText: Story = {
  args: {
    result: resultOf(
      [CHANNEL, REVENUE],
      Array.from({ length: 60 }, (_, index) => ({
        [CHANNEL.name]: REVIEWS[index % REVIEWS.length] ?? "",
        [REVENUE.name]: 1_000 + ((index * 7_919) % 9_000),
      })),
    ),
    painted: { cells: { [CHANNEL.name]: { width: 280 } } },
  },
};

/** A text column kept to one line at a width of its own, cut there with the full value on hover. */
export const FixedWidth: Story = {
  args: {
    result: WrappedText.args.result,
    painted: { cells: { [CHANNEL.name]: { width: 160, wrap: false } } },
  },
};
