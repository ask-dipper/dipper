// Made-up metric definitions, entities, and source health for the Metrics and Data health pages.

/** Icon names from Dipper's set (Lucide). A metric without one gets the default. */
export type MetricIcon = "dollar" | "receipt" | "basket" | "undo" | "repeat" | "user-plus" | "megaphone" | "target";

export type MetricDef = {
  id: string;
  icon?: MetricIcon;
  title: string;
  description: string;
  aliases: string[];
  better: "Higher is better" | "Lower is better";
  splitBy: string[];
  targets?: string[];
  apps: string[];
  /** Folder on the Metrics page, from the metric's cube. */
  area: "Sales" | "Customers" | "Marketing" | "Operations";
};

export const metricDefs: MetricDef[] = [
  { id: "net_revenue", icon: "dollar", area: "Sales", title: "Net revenue", description: "Order revenue after discounts, refunds, and returns, before shipping and taxes.", aliases: ["revenue", "sales", "net sales"], better: "Higher is better", splitBy: ["Sales channel", "Product", "Product type", "Discount code", "Order date"], targets: ["Revenue target (FY27 budget)"], apps: ["Daily pulse", "Contribution margin", "Q4 planner"] },
  { id: "gross_revenue", area: "Sales", title: "Gross revenue", description: "Order revenue before discounts, refunds, and returns.", aliases: ["revenue", "gross sales"], better: "Higher is better", splitBy: ["Sales channel", "Product", "Order date"], apps: ["Daily pulse"] },
  { id: "orders", icon: "receipt", area: "Sales", title: "Orders", description: "Orders placed, not counting test or cancelled orders.", aliases: ["order count"], better: "Higher is better", splitBy: ["Sales channel", "Discount code", "Order date"], apps: ["Daily pulse", "Shipping times"] },
  { id: "aov", icon: "basket", area: "Sales", title: "Average order value", description: "Net revenue divided by orders.", aliases: ["AOV", "basket size"], better: "Higher is better", splitBy: ["Sales channel", "Order date"], apps: ["Daily pulse"] },
  { id: "return_rate", icon: "undo", area: "Operations", title: "Return rate", description: "Returned orders divided by orders, by the date of the original order.", aliases: ["returns %"], better: "Lower is better", splitBy: ["Product", "Return reason", "Order date"], apps: ["Returns", "Daily pulse"] },
  { id: "repeat_rate", icon: "repeat", area: "Customers", title: "Repeat rate", description: "Share of first-time buyers who order again within 90 days.", aliases: ["retention", "repurchase rate"], better: "Higher is better", splitBy: ["First-order channel", "First product", "First order month"], apps: ["Repeat rate"] },
  { id: "new_customers", icon: "user-plus", area: "Customers", title: "New customers", description: "Customers whose first order fell in the period.", aliases: ["first-time buyers"], better: "Higher is better", splitBy: ["Sales channel", "Discount code", "Order date"], apps: ["New customers"] },
  { id: "ad_spend", icon: "megaphone", area: "Marketing", title: "Ad spend", description: "Spend across Meta Ads and Google Ads, in the store's currency.", aliases: ["spend", "media spend"], better: "Lower is better", splitBy: ["Platform", "Campaign", "Date"], apps: ["Ad spend", "Contribution margin"] },
  { id: "roas", icon: "target", area: "Marketing", title: "Return on ad spend", description: "Net revenue each platform reports for its ads, divided by ad spend.", aliases: ["ROAS"], better: "Higher is better", splitBy: ["Platform", "Campaign", "Date"], apps: ["Ad spend"] },
];

export const entities: { title: string; description: string; aliases: string[] }[] = [
  { title: "Wholesale account", description: "A store that buys from Acme at wholesale prices.", aliases: ["stockist", "retailer", "B2B account"] },
  { title: "Influencer", description: "A creator paid in product or cash to post about Acme.", aliases: ["creator", "ambassador"] },
];

export type SourceHealth = {
  name: string;
  what: string;
  /** "Complete up to …" */
  asOf: string;
  lastLoad: string;
  problem?: { text: string; who: string };
  status: "ok" | "late" | "broken";
};

export const sources: SourceHealth[] = [
  { name: "Shopify", what: "Orders, customers, products, and refunds", asOf: "Today 6:00 AM", lastLoad: "Today 6:04 AM", status: "ok" },
  { name: "Meta Ads", what: "Spend, clicks, and conversions", asOf: "Nov 2, 11:59 PM", lastLoad: "Failed today 6:02 AM", status: "broken", problem: { text: "Dipper can't sign in to Meta Ads anymore, so spend stopped updating on Nov 2.", who: "An admin needs to reconnect Meta Ads on the Connect page." } },
  { name: "Google Ads", what: "Spend, clicks, and conversions", asOf: "Today 5:00 AM", lastLoad: "Today 6:03 AM", status: "ok" },
  { name: "Klaviyo", what: "Email sends, clicks, and attributed revenue", asOf: "Yesterday 11:59 PM", lastLoad: "Today 6:05 AM", status: "late", problem: { text: "Klaviyo reports each day's revenue late, so yesterday may still grow a little.", who: "Nothing to do. This settles by tomorrow." } },
  { name: "Loop Returns", what: "Returns and reasons", asOf: "Today 6:00 AM", lastLoad: "Today 6:06 AM", status: "ok" },
  { name: "FY27 budget sheet", what: "Monthly revenue and order targets", asOf: "Nov 4, 3:12 PM", lastLoad: "Today 6:01 AM", status: "late", problem: { text: "3 rows on the Targets tab were set aside because their month isn't a date.", who: "Priya Shah, who mapped the sheet, can fix the rows." } },
];
