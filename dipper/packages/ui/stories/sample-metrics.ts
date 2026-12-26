// Made-up definitions for stories and tests: Acme's metrics, with a target and nuances, and the
// words it uses that have no data yet.
import type { MetricList, Term } from "@dipper/core/browser";

const WEEKLY_SALES_APP = { id: "weekly-sales", title: "Weekly sales" };
const DAILY_PULSE_APP = { id: "daily-pulse", title: "Daily pulse" };

const SALES_CHANNEL = {
  name: "sales.sales_channel",
  title: "Sales channel",
  description: "Where an order was placed, such as the online store, wholesale, or a marketplace.",
};
const SALES_SPLITS = [
  {
    ...SALES_CHANNEL,
    nuance: "Wholesale orders count on the day they're invoiced, not the day they're placed.",
  },
  { name: "sales.product_title", title: "Product", description: "The product's name in Shopify." },
  { name: "sales.discount_code", title: "Discount code" },
  { name: "sales.happened_at", title: "Order date", description: "When the order was placed." },
];
const CUSTOMER_SPLITS = [
  { name: "customers.first_order_channel", title: "First-order channel" },
  { name: "customers.customer_type", title: "Customer type", description: "New or returning." },
  { name: "customers.happened_at", title: "First order date" },
];

/** Acme's metrics: a target, a nuance, aliases, a long description, and an icon Lucide lacks. */
export const ACME_METRICS: MetricList = {
  metrics: [
    {
      name: "sales.net_revenue",
      date: "sales.happened_at",
      icon: "circle-dollar-sign",
      title: "Net revenue",
      description:
        "Order revenue after discounts, refunds, and returns, before shipping and taxes.",
      aliases: ["revenue", "sales", "net sales"],
      better: "higher",
      targets: [
        {
          name: "budget.revenue_target",
          title: "Revenue target",
          description: "The monthly revenue target by channel, from the FY27 budget sheet.",
        },
      ],
      apps: [WEEKLY_SALES_APP, DAILY_PULSE_APP],
      splitBy: SALES_SPLITS,
    },
    {
      name: "sales.gross_revenue",
      date: "sales.happened_at",
      icon: "chart-line",
      title: "Gross revenue",
      description: "Order revenue before discounts, refunds, and returns.",
      aliases: ["gross sales"],
      better: "higher",
      targets: [],
      apps: [DAILY_PULSE_APP],
      splitBy: SALES_SPLITS,
    },
    {
      name: "sales.returns",
      date: "sales.happened_at",
      icon: "undo-2",
      title: "Returns",
      description:
        "The value of items customers sent back, counted on the day the return was processed rather than the day of the original order, so a busy December shows its returns in January. Exchanges count as a return and a new order, and store credit counts the same as a refund.",
      aliases: ["refunds", "returned revenue"],
      better: "lower",
      nuance: "Loop Returns sends returns a day late, so yesterday may still grow.",
      targets: [],
      apps: [WEEKLY_SALES_APP],
      splitBy: SALES_SPLITS,
    },
    {
      name: "orders.count",
      date: "orders.happened_at",
      icon: "receipt",
      title: "Orders",
      description: "Orders placed, not counting test or cancelled orders.",
      aliases: ["order count"],
      better: "higher",
      targets: [],
      apps: [WEEKLY_SALES_APP],
      splitBy: [SALES_CHANNEL, { name: "orders.happened_at", title: "Order date" }],
    },
    {
      name: "customers.new_customers",
      date: "customers.happened_at",
      icon: "user-plus",
      title: "New customers",
      description: "Customers whose first order fell in the period.",
      aliases: ["first-time buyers"],
      better: "higher",
      targets: [],
      apps: [],
      splitBy: CUSTOMER_SPLITS,
    },
    {
      name: "customers.repeat_rate",
      icon: "sparkle-unicorn",
      title: "Repeat rate",
      description: "Share of first-time buyers who order again within 90 days.",
      aliases: ["retention", "repurchase rate"],
      targets: [],
      apps: [],
      splitBy: CUSTOMER_SPLITS,
    },
    {
      name: "budget.revenue_target",
      icon: "chart-line",
      title: "Revenue target",
      description: "The monthly revenue target by channel, from the FY27 budget sheet.",
      aliases: [],
      better: "higher",
      targetFor: "sales.net_revenue",
      targets: [],
      apps: [],
      splitBy: [
        {
          ...SALES_CHANNEL,
          name: "budget.sales_channel",
          nuance:
            "The budget has no marketplace rows. Marketplaces are planned inside the online store.",
        },
        { name: "budget.happened_at", title: "Month" },
      ],
    },
  ],
  can: { editWording: false, openCalculation: false, addMetric: false, draftMetric: false },
};

/** Words Acme uses that have no data yet. */
export const ACME_TERMS: Term[] = [
  {
    id: "influencer",
    title: "Influencer",
    aliases: ["creator", "ambassador"],
    description: "A creator paid in product or cash to post about Acme.",
  },
  {
    id: "wholesale_account",
    title: "Wholesale account",
    aliases: ["stockist", "retailer", "B2B account"],
    description: "A store that buys from Acme at wholesale prices.",
  },
];
