import type { DriverNodeSelection } from "@dipper/agent/browser";
import type { App, DatasetResult, DriverTreeComponent } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { CALENDAR, THEME } from "../../../../test/client/fake-api.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ApiError, type Api } from "../../api.ts";
import { AppView } from "../../app-view/app-view.tsx";
import { AskBox, type About } from "../../chat/ask-box.tsx";
import { PersonBubble } from "../../chat/messages.tsx";
import { PageChatProvider, type Message, type PageChat } from "../../page-chat.ts";

const REV = "orders.net_revenue";
const GROSS = "orders.gross_revenue";
const REFUNDS = "orders.refunds";
const ORDERS = "orders.count";
const AOV = "orders.aov";
const REV_EX = "orders.rev_ex_shipping";
const UNITS_PER_ORDER = "orders.units_per_order";
const PRICE_PER_UNIT = "orders.price_per_unit";
const SHIPPING_PER_ORDER = "orders.shipping_per_order";
const DAY = "orders.ordered_at.day";

interface SampleMetric {
  readonly field: string;
  readonly title: string;
  readonly cur: number;
  readonly prev?: number | undefined;
  readonly format?: "currency" | "number" | "percent" | undefined;
}

const SAMPLE_VALUES: Readonly<Record<string, SampleMetric>> = {
  net_rev: { field: REV, title: "Net revenue", cur: 142000, prev: 127800, format: "currency" },
  gross_rev: {
    field: GROSS,
    title: "Gross revenue",
    cur: 158000,
    prev: 140000,
    format: "currency",
  },
  refunds: {
    field: REFUNDS,
    title: "Refunds & returns",
    cur: 16000,
    prev: 12200,
    format: "currency",
  },
  online: { field: REV, title: "Online storefront", cur: 108000, prev: 94000, format: "currency" },
  retail: { field: REV, title: "Retail stores", cur: 48000, prev: 45200, format: "currency" },
  paid_social: { field: REV, title: "Flagship", cur: 28000, prev: 26200, format: "currency" },
  search: { field: REV, title: "Outlet", cur: 20000, prev: 19000, format: "currency" },
  online_orders: { field: ORDERS, title: "Online orders", cur: 1440, prev: 1320, format: "number" },
  online_aov: {
    field: AOV,
    title: "Average order value",
    cur: 75,
    prev: 71.21,
    format: "currency",
  },
};

function makeScalar(spec: SampleMetric, compare: boolean): DatasetResult {
  const fmt = spec.format ?? "currency";
  return {
    columns: [{ name: spec.field, title: spec.title, type: "number", format: fmt }],
    current: {
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      rows: [{ [spec.field]: spec.cur }],
      truncated: false,
    },
    comparison:
      compare && spec.prev !== undefined
        ? {
            compare: "previous_period",
            dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
            rows: [{ [spec.field]: spec.prev }],
            truncated: false,
          }
        : null,
    note: null,
  };
}

function makeSparkline(spec: SampleMetric, compare: boolean): DatasetResult {
  const prev = spec.prev ?? spec.cur;
  const factors = [0.88, 0.92, 0.97, 1.0];
  return {
    columns: [
      { name: DAY, title: "Ordered at", type: "time" },
      { name: spec.field, title: spec.title, type: "number", format: spec.format ?? "currency" },
    ],
    current: {
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      rows: factors.map((f, i) => ({
        [DAY]: `2026-11-${String(2 + i * 7).padStart(2, "0")}T00:00:00.000`,
        [spec.field]: Math.round(spec.cur * f),
      })),
      truncated: false,
    },
    comparison: compare
      ? {
          compare: "previous_period",
          dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
          rows: factors.map((f) => ({ [spec.field]: Math.round(prev * f) })),
          truncated: false,
        }
      : null,
    note: null,
  };
}

type AppDatasets = NonNullable<App["datasets"]>;

function treeDatasets(): AppDatasets {
  const result: Record<string, AppDatasets[string]> = {};
  for (const [name, spec] of Object.entries(SAMPLE_VALUES)) {
    result[name] = {
      measures: [spec.field],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      compare: true,
    };
  }
  return result;
}

const TREE_ROOT = {
  id: "net_rev",
  label: "Net revenue",
  dataset: "net_rev",
  field: REV,
  relation: "signed_sum" as const,
  sparkline: true,
  children: [
    {
      id: "gross_rev",
      label: "Gross sales",
      dataset: "gross_rev",
      field: GROSS,
      sign: "add" as const,
      relation: "sum" as const,
      sparkline: true,
      children: [
        {
          id: "online",
          label: "Online storefront",
          subtitle: "Channel = online",
          dataset: "online",
          field: REV,
          relation: "product" as const,
          sparkline: true,
          children: [
            { id: "online_orders", label: "Orders", dataset: "online_orders", field: ORDERS },
            { id: "online_aov", label: "Average order value", dataset: "online_aov", field: AOV },
          ],
        },
        {
          id: "retail",
          label: "Retail stores",
          subtitle: "Channel = retail",
          dataset: "retail",
          field: REV,
          collapsed: true,
          children: [
            { id: "paid_social", label: "Flagship", dataset: "paid_social", field: REV },
            { id: "search", label: "Outlet", dataset: "search", field: REV },
          ],
        },
      ],
    },
    {
      id: "refunds",
      label: "Refunds & returns",
      dataset: "refunds",
      field: REFUNDS,
      sign: "subtract" as const,
      direction: "down_is_good" as const,
      sparkline: true,
    },
  ],
};

function makeApp(embedded: boolean): App {
  return {
    id: embedded ? "revenue-dashboard" : "revenue-drivers",
    title: embedded ? "Revenue dashboard" : "Net revenue drivers",
    inputs: {
      range: {
        type: "date_range",
        default: { operator: "in_last", count: 4, unit: "week", compare: "previous_period" },
      },
    },
    datasets: treeDatasets(),
    layout: embedded
      ? [
          {
            id: "kpi_rev",
            type: "kpi",
            at: { x: 0, y: 0, w: 6, h: 8 },
            dataset: "net_rev",
            field: REV,
          },
          {
            id: "kpi_ord",
            type: "kpi",
            at: { x: 6, y: 0, w: 6, h: 8 },
            dataset: "online_orders",
            field: ORDERS,
          },
          {
            id: "rev_tree",
            type: "driver_tree",
            at: { x: 0, y: 8, w: 12, h: 24 },
            title: "Driver breakdown",
            root: TREE_ROOT,
          },
        ]
      : {
          fill: {
            id: "rev_tree",
            type: "driver_tree",
            root: TREE_ROOT,
          },
        },
  };
}

const STORY_SPLIT_DIMENSIONS = [
  { name: "orders.sales_channel", title: "Sales channel", cube: "orders", cubeTitle: "Orders" },
  { name: "orders.region", title: "Region", cube: "orders", cubeTitle: "Orders" },
  { name: "products.product_type", title: "Product type", cube: "products", cubeTitle: "Products" },
  { name: "orders.customer_type", title: "Customer type", cube: "orders", cubeTitle: "Orders" },
] as const;

const STORY_SLICES: Readonly<Record<string, readonly (readonly [string, number, number])[]>> = {
  "orders.sales_channel": [
    ["Web", 0.56, 0.53],
    ["POS", 0.28, 0.3],
    ["Wholesale", 0.16, 0.17],
  ],
  "orders.region": [
    ["Northeast", 0.38, 0.35],
    ["West Coast", 0.34, 0.36],
    ["Midwest", 0.18, 0.19],
    ["South", 0.1, 0.1],
  ],
  "products.product_type": [
    ["Apparel", 0.34, 0.31],
    ["Footwear", 0.24, 0.25],
    ["Outerwear", 0.16, 0.15],
    ["Accessories", 0.1, 0.12],
    ["Bags", 0.06, 0.07],
    ["Headwear", 0.04, 0.04],
    ["Home", 0.04, 0.04],
    ["Gift cards", 0.02, 0.02],
  ],
  "orders.customer_type": [
    ["Returning", 0.64, 0.6],
    ["First-time", 0.36, 0.4],
  ],
};

function makeStorySplit(
  spec: SampleMetric,
  dimension: string,
  compare: boolean,
  depthScale: number,
): DatasetResult {
  const parts = STORY_SLICES[dimension] ?? [["Other", 1, 1]];
  const isRate = spec.field === AOV;
  const aggType = isRate ? "number" : spec.format === "number" ? "count" : "sum";
  const fmt = spec.format ?? "currency";
  const scale = (total: number, share: number, idx: number) =>
    isRate ? Math.round(total * (0.9 + idx * 0.06)) : Math.round(total * depthScale * share);
  return {
    columns: [
      { name: dimension, title: dimension, type: "string" },
      { name: spec.field, title: spec.title, type: "number", format: fmt, aggType },
    ],
    current: {
      dates: { match: "in", periods: [{ first: "2026-11-01", last: "2026-11-28" }] },
      rows: parts.map(([label, share], idx) => ({
        [dimension]: label,
        [spec.field]: scale(spec.cur, share, idx),
      })),
      truncated: false,
    },
    comparison:
      compare && spec.prev !== undefined
        ? {
            compare: "previous_period",
            dates: { match: "in", periods: [{ first: "2026-10-04", last: "2026-10-31" }] },
            rows: parts.map(([label, , share], idx) => ({
              [dimension]: label,
              [spec.field]: scale(spec.prev ?? spec.cur, share, idx),
            })),
            truncated: false,
          }
        : null,
    note: null,
  };
}

function storyDatasetReply(
  spec: SampleMetric,
  readOpts: Parameters<Api["runDataset"]>[3],
  compare: boolean,
): DatasetResult {
  const depthScale = Math.pow(0.55, readOpts?.slice?.length ?? 0);
  if (readOpts?.splitBy !== undefined) {
    return makeStorySplit(spec, readOpts.splitBy, compare, depthScale);
  }
  const scaled: SampleMetric =
    depthScale === 1
      ? spec
      : {
          ...spec,
          cur: Math.round(spec.cur * depthScale),
          ...(spec.prev === undefined ? {} : { prev: Math.round(spec.prev * depthScale) }),
        };
  return readOpts?.sparkline === true
    ? makeSparkline(scaled, compare)
    : makeScalar(scaled, compare);
}

function storyApi(options: { readonly compare?: boolean; readonly restrict?: string } = {}) {
  const compare = options.compare ?? true;
  return sampleApi({
    listSplitDimensions: async () => Promise.resolve({ dimensions: [...STORY_SPLIT_DIMENSIONS] }),
    runDataset: async (_app, dataset, _inputs, readOpts) => {
      if (options.restrict === dataset) {
        return Promise.reject(new ApiError("Hidden from your group.", { code: "restricted" }));
      }
      const spec = SAMPLE_VALUES[dataset];
      if (spec === undefined) {
        return Promise.reject(new Error(`Unknown story dataset: ${dataset}`));
      }
      return Promise.resolve(storyDatasetReply(spec, readOpts, compare));
    },
  });
}

const meta: Meta<typeof AppView> = {
  title: "Components/Driver tree",
  component: AppView,
  parameters: { layout: "fullscreen" },
};
export default meta;

type Story = StoryObj<typeof AppView>;

export const FullPage: Story = {
  render: () => (
    <div className="flex h-screen flex-col">
      <AppView
        app={makeApp(false)}
        theme={THEME}
        weekStart={CALENDAR.weekStart}
        timezone={CALENDAR.timezone}
        api={storyApi()}
      />
    </div>
  ),
};

export const EmbeddedInDashboard: Story = {
  render: () => (
    <div className="min-h-screen">
      <AppView
        app={makeApp(true)}
        theme={THEME}
        weekStart={CALENDAR.weekStart}
        timezone={CALENDAR.timezone}
        api={storyApi()}
      />
    </div>
  ),
};

export const RestrictedBranch: Story = {
  render: () => (
    <div className="flex h-screen flex-col">
      <AppView
        app={makeApp(false)}
        theme={THEME}
        weekStart={CALENDAR.weekStart}
        timezone={CALENDAR.timezone}
        api={storyApi({ restrict: "retail" })}
      />
    </div>
  ),
};

export const NoComparison: Story = {
  render: () => (
    <div className="flex h-screen flex-col">
      <AppView
        app={makeApp(false)}
        theme={THEME}
        weekStart={CALENDAR.weekStart}
        timezone={CALENDAR.timezone}
        api={storyApi({ compare: false })}
      />
    </div>
  ),
};

interface SentEntry {
  readonly id: number;
  readonly message: Message;
}

function StoryChatPane({
  entries,
  about,
  onSend,
}: {
  readonly entries: readonly SentEntry[];
  readonly about: About | undefined;
  readonly onSend: (message: Message) => void;
}): ReactNode {
  return (
    <aside className="flex w-[380px] shrink-0 flex-col border-l bg-background">
      <div className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">Ask Dipper</h2>
        <p className="text-xs text-fg-3">Hover or select a node card and click the message icon.</p>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {entries.length === 0 ? (
          <p className="text-xs text-fg-3">
            No question sent yet. Attach a node chip to inspect the frozen metadata in the composer.
          </p>
        ) : (
          entries.map(({ id, message }) => (
            <PersonBubble key={id} node={message.node}>
              {message.text}
            </PersonBubble>
          ))
        )}
      </div>
      <div className="border-t p-3">
        <AskBox placeholder="Ask about this driver…" about={about} onSend={onSend} />
      </div>
    </aside>
  );
}

function AskAboutNodeDemo(): ReactNode {
  const [about, setAbout] = useState<About>();
  const [entries, setEntries] = useState<readonly SentEntry[]>([]);

  const askAboutNode = useCallback((selection: DriverNodeSelection) => {
    setAbout({
      node: structuredClone(selection),
      taken: () => {
        setAbout(undefined);
      },
    });
  }, []);

  const handleSend = useCallback((message: Message) => {
    setEntries((prev) => [...prev, { id: prev.length + 1, message }]);
  }, []);

  const chat = useMemo<PageChat>(
    () => ({ conversations: undefined, ask: handleSend, open: () => undefined, askAboutNode }),
    [askAboutNode, handleSend],
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageChatProvider value={chat}>
          <AppView
            app={makeApp(false)}
            theme={THEME}
            weekStart={CALENDAR.weekStart}
            timezone={CALENDAR.timezone}
            api={storyApi()}
          />
        </PageChatProvider>
      </div>
      <StoryChatPane entries={entries} about={about} onSend={handleSend} />
    </div>
  );
}

export const AskAboutNode: Story = {
  render: () => <AskAboutNodeDemo />,
};

const LARGE_DIRECTIONAL_VALUES: Readonly<Record<string, SampleMetric>> = {
  large_rev: {
    field: REV,
    title: "Net revenue",
    cur: 66_316_568,
    prev: 10_985_916,
    format: "currency",
  },
  large_orders: {
    field: ORDERS,
    title: "Orders",
    cur: 281_201,
    prev: 42_349,
    format: "number",
  },
  large_ecom: {
    field: ORDERS,
    title: "Ecommerce orders",
    cur: 279_720,
    prev: 42_000,
    format: "number",
  },
  large_pos: {
    field: ORDERS,
    title: "Point-of-sale orders",
    cur: 1_481,
    prev: 344,
    format: "number",
  },
  large_aov: {
    field: AOV,
    title: "Average order value",
    cur: 235.83,
    prev: 259.41,
    format: "currency",
  },
  large_rev_ex: {
    field: REV_EX,
    title: "Revenue excluding shipping per order",
    cur: 229.06,
    prev: 253.78,
    format: "currency",
  },
  large_shipping: {
    field: SHIPPING_PER_ORDER,
    title: "Net shipping per order",
    cur: 6.77,
    prev: 5.65,
    format: "currency",
  },
  large_units: {
    field: UNITS_PER_ORDER,
    title: "Net units per order",
    cur: 1.5,
    prev: 1.505,
    format: "number",
  },
  large_price: {
    field: PRICE_PER_UNIT,
    title: "Net product sales per unit",
    cur: 154,
    prev: 170.5,
    format: "currency",
  },
};

const LARGE_DIRECTIONAL_ROOT = {
  id: "net_rev",
  label: "Net revenue",
  dataset: "large_rev",
  field: REV,
  relation: "product" as const,
  children: [
    {
      id: "orders",
      label: "Orders",
      dataset: "large_orders",
      field: ORDERS,
      relation: "sum" as const,
      children: [
        { id: "ecom", label: "Ecommerce orders", dataset: "large_ecom", field: ORDERS },
        { id: "pos", label: "Point-of-sale orders", dataset: "large_pos", field: ORDERS },
      ],
    },
    {
      id: "aov",
      label: "Average order value",
      dataset: "large_aov",
      field: AOV,
      relation: "sum" as const,
      children: [
        {
          id: "rev_ex",
          label: "Revenue excluding shipping per order",
          dataset: "large_rev_ex",
          field: REV_EX,
          relation: "directional" as const,
          children: [
            {
              id: "units",
              label: "Net units per order",
              dataset: "large_units",
              field: UNITS_PER_ORDER,
            },
            {
              id: "price",
              label: "Net product sales per unit",
              dataset: "large_price",
              field: PRICE_PER_UNIT,
            },
          ],
        },
        {
          id: "shipping",
          label: "Net shipping per order",
          dataset: "large_shipping",
          field: SHIPPING_PER_ORDER,
        },
      ],
    },
  ],
};

interface ScalarTreeStory {
  readonly id: string;
  readonly title: string;
  readonly values: Readonly<Record<string, SampleMetric>>;
  readonly root: DriverTreeComponent["root"];
}

function scalarTreeApp(story: ScalarTreeStory): App {
  const datasets: Record<string, AppDatasets[string]> = {};
  for (const [name, spec] of Object.entries(story.values)) {
    datasets[name] = {
      measures: [spec.field],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      compare: true,
    };
  }
  return {
    id: story.id,
    title: story.title,
    inputs: {
      range: {
        type: "date_range",
        default: { operator: "in_last", count: 4, unit: "week", compare: "previous_period" },
      },
    },
    datasets,
    layout: {
      fill: {
        id: "rev_tree",
        type: "driver_tree",
        root: story.root,
      },
    },
  };
}

function ScalarTreeDemo({ story }: { readonly story: ScalarTreeStory }): ReactNode {
  return (
    <div className="flex h-screen flex-col">
      <AppView
        app={scalarTreeApp(story)}
        theme={THEME}
        weekStart={CALENDAR.weekStart}
        timezone={CALENDAR.timezone}
        api={sampleApi({
          runDataset: async (_app, dataset) => {
            const spec = story.values[dataset];
            if (spec === undefined) {
              return Promise.reject(new Error(`Unknown story dataset: ${dataset}`));
            }
            return Promise.resolve(makeScalar(spec, true));
          },
        })}
      />
    </div>
  );
}

const LARGE_DIRECTIONAL: ScalarTreeStory = {
  id: "large-directional-drivers",
  title: "Large-scale & directional drivers",
  values: LARGE_DIRECTIONAL_VALUES,
  root: LARGE_DIRECTIONAL_ROOT,
};

const GROSS_PER_UNIT = "orders.gross_per_unit";
const DISCOUNT_RATE = "orders.discount_rate";
const REFUND_RATE = "orders.refund_rate";

/** Average order value down to price and rates, where every level adds up to the one above. */
const FORMULA: ScalarTreeStory = {
  id: "order-value-drivers",
  title: "Order value drivers",
  values: {
    aov: { field: AOV, title: "Average order value", cur: 262.87, prev: 259.22 },
    rev_ex: {
      field: REV_EX,
      title: "Revenue excluding shipping, per order",
      cur: 256.9,
      prev: 253.2,
    },
    shipping: { field: SHIPPING_PER_ORDER, title: "Net shipping per order", cur: 5.97, prev: 6.02 },
    units: {
      field: UNITS_PER_ORDER,
      title: "Units per order",
      cur: 1.38,
      prev: 1.42,
      format: "number",
    },
    price: {
      field: PRICE_PER_UNIT,
      title: "Net product sales per unit",
      cur: 185.942205,
      prev: 178.481164,
    },
    gross: {
      field: GROSS_PER_UNIT,
      title: "Gross product sales per unit",
      cur: 277.65,
      prev: 270.59,
    },
    discount: {
      field: DISCOUNT_RATE,
      title: "Product discount rate",
      cur: 0.33,
      prev: 0.34,
      format: "percent",
    },
    refund: {
      field: REFUND_RATE,
      title: "Product refund rate",
      cur: 0.0003,
      prev: 0.0004,
      format: "percent",
    },
  },
  root: {
    id: "aov",
    dataset: "aov",
    field: AOV,
    relation: "sum",
    children: [
      {
        id: "rev_ex",
        dataset: "rev_ex",
        field: REV_EX,
        relation: "product",
        children: [
          { id: "units", dataset: "units", field: UNITS_PER_ORDER },
          {
            id: "price",
            dataset: "price",
            field: PRICE_PER_UNIT,
            relation: "formula",
            formula: "gross * (1 - discount - refund)",
            children: [
              { id: "gross", dataset: "gross", field: GROSS_PER_UNIT },
              {
                id: "discount",
                dataset: "discount",
                field: DISCOUNT_RATE,
                direction: "down_is_good",
                subtitle: "Product discounts ÷ gross product sales",
              },
              {
                id: "refund",
                dataset: "refund",
                field: REFUND_RATE,
                direction: "down_is_good",
                format: { decimals: 2 },
              },
            ],
          },
        ],
      },
      { id: "shipping", dataset: "shipping", field: SHIPPING_PER_ORDER },
    ],
  },
};

export const LargeScaleAndDirectional: Story = {
  render: () => <ScalarTreeDemo story={LARGE_DIRECTIONAL} />,
};

export const FormulaAndWaterfall: Story = {
  render: () => <ScalarTreeDemo story={FORMULA} />,
};
