// Storybook only. Both layouts share the same Acme examples.
import {
  Bell,
  BookOpen,
  Boxes,
  Cable,
  CircleHelp,
  LayoutDashboard,
  Database,
  Repeat2,
} from "lucide-react";

export const kinds = {
  Collections: Boxes,
  "App templates": LayoutDashboard,
  Questions: CircleHelp,
  Routines: Repeat2,
  Alerts: Bell,
  Skills: BookOpen,
  Connectors: Cable,
  "Data models": Database,
};
export type Kind = keyof typeof kinds;
type Origin = "Dipper" | "Acme" | "You" | "Priya";
export const roles = ["Admin", "Editor", "Developer"] as const;
export type Role = (typeof roles)[number];

export interface Entry {
  id: string;
  kind: Kind;
  title: string;
  by: Origin;
  description: string;
  example: string;
  needs?: string[];
  // The first choice is the suggested answer, not a committed change.
  ask?: [string, string, string];
  steps?: [string, string][];
  sources?: [string, string][];
  chart?: [string, string, number[]];
}

export const collections: Entry[] = [
  {
    id: "stock",
    kind: "Collections",
    title: "Stay ahead of stockouts",
    by: "Dipper",
    description: "Find products running low, get a warning and decide what to reorder each Monday.",
    example:
      "The buying team can see days of cover by product, gets a low stock warning and receives a weekly reorder list.",
    steps: [
      ["cover", "Stock cover shows days left for every active product."],
      ["low", "A test warning names the products below your threshold."],
      ["buy", "The buying team has reviewed a sample reorder list and its schedule."],
    ],
  },
  {
    id: "trade",
    kind: "Collections",
    title: "Run the Monday trading meeting",
    by: "Acme",
    description:
      "Give the team one sales view, a weekly briefing and a way to investigate surprises.",
    example: "Everyone brings the same numbers to the meeting and can explain the biggest change.",
    steps: [
      ["shopify-sales", "Finance has verified net revenue against Shopify for last week."],
      ["sales", "The dashboard shows net revenue by sales channel."],
      ["brief", "Monday’s briefing arrives before the meeting."],
      ["change", "A team member can explain the largest change by channel."],
    ],
  },
  {
    id: "loyal",
    kind: "Collections",
    title: "Bring customers back",
    by: "Dipper",
    description: "Measure repeat orders and see which email campaigns bring shoppers back.",
    example:
      "Marketing can compare repeat purchase rates and identify campaigns that precede a second order.",
    steps: [
      ["repeat", "Repeat rates are visible by first purchase month."],
      ["email", "Campaign results match a sample from Klaviyo."],
      ["return", "Marketing receives a monthly retention review."],
    ],
  },
];

const apps: Entry[] = [
  {
    id: "cover",
    kind: "App templates",
    by: "Dipper",
    title: "Stock cover",
    description: "Days of stock left by product and location at the current sales pace.",
    needs: ["Orders", "Inventory"],
    chart: [
      "Days of cover",
      "18 days",
      [30, 29, 27, 28, 24, 21, 20, 19, 16, 27, 26, 23, 21, 22, 19, 18],
    ],
    example: "Canvas tote has 6 days left at 14 units a day. The next delivery is in 10 days.",
    ask: ["How far back should I look for the sales pace?", "Last 28 days", "Last 7 days"],
  },
  {
    id: "sales",
    kind: "App templates",
    by: "Acme",
    title: "Weekly trading",
    description: "Net revenue, orders and average order value split by sales channel.",
    needs: ["Orders"],
    chart: ["Net revenue", "$41,200", [21, 27, 25, 32, 30, 31, 24, 27, 30, 35, 32, 38, 35, 41]],
    example: "Online store revenue rose $4,400 compared with last week. Wholesale was flat.",
    ask: ["What should the dashboard compare against?", "Last week", "Last year"],
  },
  {
    id: "repeat",
    kind: "App templates",
    by: "Dipper",
    title: "Repeat purchases",
    description: "Follow each month’s new customers through their second purchase.",
    needs: ["Orders", "Customers"],
    chart: [
      "Repeat purchase rate",
      "32%",
      [23, 25, 24, 28, 27, 29, 27, 24, 26, 27, 30, 31, 30, 32],
    ],
    example: "32 of every 100 first-time buyers in May placed another order within 90 days.",
    ask: ["When does a second order count?", "Within 90 days", "Within 60 days"],
  },
];
const questions: Entry[] = [
  {
    id: "risk",
    kind: "Questions",
    by: "Dipper",
    title: "What will sell out before our next delivery?",
    description: "Compare on-hand stock with 14 days of expected demand.",
    needs: ["Orders", "Inventory"],
    example:
      "Canvas tote runs out in 6 days. At this pace, we need 112 more units to cover the next 14 days.",
  },
  {
    id: "basket",
    kind: "Questions",
    by: "Acme",
    title: "Which products are often bought together?",
    description: "Look for bundle ideas in the last 90 days of orders.",
    needs: ["Orders"],
    example:
      "One in four canvas tote orders also included the travel pouch, compared with one in ten orders overall.",
  },
  {
    id: "second",
    kind: "Questions",
    by: "Dipper",
    title: "Which first purchases lead to a second order?",
    description: "Compare customers who had at least 90 days to return.",
    needs: ["Orders", "Customers"],
    example:
      "38% of first-time tote buyers ordered again within 90 days, compared with 32% overall.",
  },
  {
    id: "campaign",
    kind: "Questions",
    by: "Dipper",
    title: "Which emails brought customers back?",
    description: "Compare repeat purchases after campaign clicks.",
    needs: ["Email events", "Orders"],
    example:
      "The restock email preceded 42 repeat orders within five days of a click. This doesn’t establish causation.",
  },
];
const automations: Entry[] = [
  {
    id: "buy",
    kind: "Routines",
    by: "Dipper",
    title: "Monday reorder list",
    description: "Start the week with suggested quantities for your fastest sellers.",
    needs: ["Inventory", "Orders"],
    example: "Reorder 112 canvas totes and 36 blue flasks to cover the next two weeks.",
    ask: ["When should I prepare the list?", "Monday at 8 am", "Monday at 10 am"],
  },
  {
    id: "brief",
    kind: "Routines",
    by: "Acme",
    title: "Monday trading report",
    description: "Explain last week’s sales and flag the channels worth discussing.",
    needs: ["Orders"],
    example: "Net revenue was $41,200, up 12%. Online sales accounted for the entire increase.",
    ask: ["When is your trading meeting?", "Monday at 9 am", "Monday at 11 am"],
  },
  {
    id: "return",
    kind: "Routines",
    by: "Dipper",
    title: "Monthly retention review",
    description: "Check how quickly recent customers return and what they buy next.",
    needs: ["Customers", "Orders"],
    example:
      "May’s repeat rate rose 3 percentage points. Travel pouches were the most common second purchase.",
    ask: ["When should the review arrive?", "First weekday at 9 am", "Last weekday at 4 pm"],
  },
  {
    id: "low",
    kind: "Alerts",
    by: "Dipper",
    title: "Low stock warning",
    description: "Get a message when a product falls below a week of stock.",
    needs: ["Inventory", "Orders"],
    example: "Canvas tote has 84 units left. That’s 6 days of cover at the current pace.",
    ask: ["Warn me when stock falls below…", "7 days of cover", "14 days of cover"],
  },
  {
    id: "dip",
    kind: "Alerts",
    by: "Acme",
    title: "Revenue dip",
    description: "Catch unusually slow sales days compared with the same weekday.",
    needs: ["Orders"],
    example:
      "Tuesday finished 24% below the previous four Tuesdays. The largest gap was in wholesale.",
    ask: ["How big a drop should trigger a message?", "More than 20%", "More than 10%"],
  },
];
const skills: Entry[] = [
  {
    id: "change",
    kind: "Skills",
    by: "Dipper",
    title: "Explain a change",
    description: "Break down a metric by channel, product and customer mix.",
    example:
      "Compare this week with last week. Rank channels by their contribution to the change and check that the parts add up.",
  },
  {
    id: "promo",
    kind: "Skills",
    by: "Acme",
    title: "Promotion recap",
    description: "Use Acme’s rules to review a promotion with the finance team.",
    example:
      "Compare net sales to the prior four matching weekdays. Exclude gift cards and report refunds separately.",
  },
  {
    id: "restock",
    kind: "Skills",
    by: "You",
    title: "Review a purchase order",
    description: "Check proposed order quantities against two weeks of demand.",
    example:
      "Ask for the proposed order, compare against the last 28 days of sales and list any excess by product.",
  },
  {
    id: "launch",
    kind: "Skills",
    by: "Priya",
    title: "Launch review",
    description: "Compare the first seven days of two product launches.",
    example:
      "Ask for both launch dates and product names. Compare daily sell-through and flag days when stock ran out.",
  },
];
const connectors: Entry[] = [
  {
    id: "shopify",
    kind: "Connectors",
    title: "Shopify",
    by: "Dipper",
    description: "Sales, customers, stock and online store activity.",
    example: "Shopify orders power Acme’s weekly trading report.",
    sources: [
      ["Orders", "Order lines, refunds and payments"],
      ["Products", "Products and variants"],
      ["Customers", "Customer records"],
      ["Inventory", "Stock by location"],
      ["Inventory history", "Historical stock levels"],
      ["Sale costs", "Product costs at the time of sale"],
      ["Discounts", "Codes and automatic discounts"],
      ["Sessions", "Visits to the online store"],
      ["Subscriptions", "Recurring orders"],
      ["Gift cards", "Gift card balances"],
      ["Landing pages", "Entry pages"],
      ["Store credit summaries", "Account balances"],
      ["Store credit transactions", "Credit issued and redeemed"],
    ],
  },
  {
    id: "klaviyo",
    kind: "Connectors",
    title: "Klaviyo",
    by: "Dipper",
    description: "Email campaigns and customer activity.",
    example: "Compare repeat orders after a campaign click.",
    sources: [["Email events", "Campaigns, opens and clicks"]],
  },
];
const models: Entry[] = [
  {
    id: "shopify-sales",
    kind: "Data models",
    title: "Shopify sales",
    by: "Dipper",
    description:
      "Use the same definitions of net revenue, order count and average order value in apps and reports.",
    needs: ["Orders"],
    example:
      "Net revenue is product sales less discounts and returns, before shipping and tax. Break it down by day or sales channel.",
    ask: ["Which sales channels should I include?", "All channels", "Online store only"],
  },
  {
    id: "email",
    kind: "Data models",
    title: "Email performance",
    by: "Dipper",
    description: "Measure repeat orders and revenue after a campaign click.",
    needs: ["Email events", "Orders"],
    example:
      "Repeat revenue counts orders from returning customers within the chosen number of days after a click. Compare campaigns by send date.",
    ask: ["How long after a click should an order count?", "5 days", "7 days"],
  },
  {
    id: "profit",
    kind: "Data models",
    title: "Product margin",
    by: "Dipper",
    description: "Calculate gross profit and margin by product.",
    needs: ["Orders", "Sale costs"],
    example:
      "Gross profit is net revenue less the cost recorded at the time of sale. Divide gross profit by net revenue to get the margin.",
    ask: ["How should I handle missing costs?", "Flag incomplete totals", "Exclude those products"],
  },
];
export const catalog = [
  ...collections,
  ...apps,
  ...questions,
  ...automations,
  ...skills,
  ...connectors,
  ...models,
];
export function entry(id: string): Entry {
  const match = catalog.find((item) => item.id === id);
  if (!match) {
    throw new Error(`Unknown example: ${id}`);
  }
  return match;
}
interface Sources {
  enabled?: string[];
}
export function loading(name: string, demo: Sources): boolean {
  return (
    ["Orders", "Products", "Inventory", "Customers"].includes(name) ||
    demo.enabled?.includes(name) === true
  );
}
export const missing = (item: Entry, demo: Sources): string[] =>
  (item.needs ?? []).filter((source) => !loading(source, demo));
