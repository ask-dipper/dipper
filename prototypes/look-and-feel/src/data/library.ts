// Made-up apps and hubs for the Apps page. Times are as Sam would see them on Friday morning.

export type LibraryApp = {
  id: string;
  title: string;
  description: string;
  updated: string;
  by: string;
  /** When Sam last opened it, as a rank (1 = most recent) and a label. */
  opened?: [number, string];
  pinned?: boolean;
  /** Sam created it or published it last. */
  mine?: boolean;
  /** "new": Sam's draft, never published. "editing": published, with Sam's open edits. */
  draft?: "new" | "editing";
  archived?: string;
  /** Restricted to these groups. Missing means Workspace: everyone who can sign in. */
  groups?: string[];
};

export type LibraryHub = {
  id: string;
  name: string;
  description: string;
  /** App ids in tab order. */
  apps: string[];
  pinned?: boolean;
  archived?: string;
};

export const libraryApps: LibraryApp[] = [
  { id: "daily-pulse", title: "Daily pulse", description: "Revenue, orders, and returns for the last 8 weeks.", updated: "2 days ago", by: "Priya Shah", opened: [1, "Opened 6:02 AM"], pinned: true },
  { id: "returns", title: "Returns", description: "Return rate by product and reason, with refunds.", updated: "last week", by: "Sam Rivera", opened: [3, "Opened yesterday"], mine: true, draft: "editing" },
  { id: "contribution-margin", title: "Contribution margin", description: "Margin after shipping, fees, and ad spend, by channel.", updated: "Oct 28", by: "Priya Shah", opened: [2, "Opened yesterday"], groups: ["finance"] },
  { id: "new-customers", title: "New customers", description: "First orders by channel and the discount codes they used.", updated: "3 days ago", by: "Jordan Lee" },
  { id: "repeat-rate", title: "Repeat rate", description: "How many first-time buyers order again within 90 days.", updated: "Oct 30", by: "Jordan Lee", opened: [5, "Opened Monday"] },
  { id: "wholesale", title: "Wholesale", description: "Orders and margin for each wholesale account.", updated: "Oct 15", by: "Sam Rivera", mine: true, groups: ["finance"] },
  { id: "ad-spend", title: "Ad spend", description: "Spend, clicks, and return on ad spend by platform.", updated: "yesterday", by: "Jordan Lee", opened: [4, "Opened Tuesday"] },
  { id: "email-campaigns", title: "Email campaigns", description: "Klaviyo sends, clicks, and the revenue each one brought in.", updated: "Oct 22", by: "Jordan Lee" },
  { id: "inventory-cover", title: "Inventory cover", description: "Weeks of stock left for each product at the current sales pace.", updated: "4 days ago", by: "Alex Kim" },
  { id: "shipping-times", title: "Shipping times", description: "Days from order to delivery, by carrier and region.", updated: "Oct 19", by: "Alex Kim" },
  { id: "q4-planner", title: "Q4 planner", description: "Try budgets and discount levels against last year's holiday sales.", updated: "Sep 30", by: "Priya Shah", pinned: true, groups: ["finance"] },
  { id: "subscriptions", title: "Subscriptions", description: "New, paused, and cancelled subscriptions from Recharge.", updated: "20 minutes ago", by: "Sam Rivera", mine: true, draft: "new", groups: [] },
  { id: "bfcm-2025", title: "BFCM 2025", description: "Black Friday to Cyber Monday, hour by hour.", updated: "Dec 2, 2025", by: "Priya Shah", archived: "Archived by Priya Shah on Jan 6" },
];

export const libraryHubs: LibraryHub[] = [
  { id: "sales", name: "Sales", description: "The numbers the team checks every morning.", apps: ["daily-pulse", "returns", "contribution-margin", "new-customers", "repeat-rate", "wholesale"], pinned: true },
  { id: "marketing", name: "Marketing", description: "Paid ads, email, and the customers they bring in.", apps: ["ad-spend", "email-campaigns", "new-customers"] },
  { id: "operations", name: "Operations", description: "Stock, shipping, and delivery.", apps: ["inventory-cover", "shipping-times"] },
  { id: "holiday-2025", name: "Holiday 2025", description: "Last year's holiday season.", apps: ["bfcm-2025"], archived: "Archived by Priya Shah on Jan 6" },
];
