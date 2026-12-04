// Made-up people, groups, approvals, and automations for Settings and the Automations page.

export type Role = "viewer" | "editor" | "developer";

export type Person = {
  name: string;
  email: string;
  initials: string;
  role: Role;
  admin?: boolean;
  groups: string[];
  lastSeen: string;
  /** Joined through an allowed domain and not yet edited by an admin. */
  byDomain?: boolean;
  invited?: boolean;
};

export const people: Person[] = [
  { name: "Maya Chen", email: "maya@acme.com", initials: "MC", role: "developer", admin: true, groups: ["finance", "pii", "lake"], lastSeen: "Today" },
  { name: "Priya Shah", email: "priya@acme.com", initials: "PS", role: "developer", groups: ["finance"], lastSeen: "Today" },
  { name: "Sam Rivera", email: "sam@acme.com", initials: "SR", role: "editor", admin: true, groups: ["marketing"], lastSeen: "Today" },
  { name: "Jordan Lee", email: "jordan@acme.com", initials: "JL", role: "editor", groups: ["marketing"], lastSeen: "Yesterday" },
  { name: "Alex Kim", email: "alex@acme.com", initials: "AK", role: "viewer", groups: ["operations"], lastSeen: "Nov 3" },
  { name: "Dana Ortiz", email: "dana@acme.com", initials: "DO", role: "viewer", groups: [], lastSeen: "Today", byDomain: true },
  { name: "Lee Park", email: "lee@acme.com", initials: "LP", role: "viewer", groups: [], lastSeen: "Never", invited: true },
];

export const groups: { id: string; description: string; builtIn?: boolean }[] = [
  { id: "everyone", description: "Everyone who can sign in", builtIn: true },
  { id: "finance", description: "Margins, COGS, and the planner" },
  { id: "marketing", description: "Ad spend and email" },
  { id: "operations", description: "Stock and shipping" },
  { id: "pii", description: "Customer names and emails", builtIn: true },
  { id: "lake", description: "Raw tables in the sandbox", builtIn: true },
];

export const domains = ["acme.com"];

export type Approval = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  by: string;
  when: string;
  diff?: [string, string][];
};

export const approvals: Approval[] = [
  {
    id: "budget",
    kind: "Sheet mapped to a role",
    title: "FY27 budget sheet → budget",
    detail: "Monthly revenue and order targets by channel. The checks passed on 1,000 sample rows.",
    by: "Priya Shah",
    when: "2 hours ago",
    diff: [
      ["Sheet", "FY27 Budget · Targets tab"],
      ["Role", "budget (monthly, by channel)"],
      ["Feeds", "Net revenue vs budget, on 3 apps"],
    ],
  },
  {
    id: "email",
    kind: "First email to an outside address",
    title: "Weekly sales email to ops@shipfast.co",
    detail: "Mondays at 8:00 AM. Uses only data everyone can see.",
    by: "Alex Kim",
    when: "Nov 4",
  },
];

export type Automation = {
  id: string;
  name: string;
  trigger: string;
  where: string;
  owner: string;
  mine?: boolean;
  last: string;
  ok?: boolean;
  paused?: string;
};

export const automations: Automation[] = [
  { id: "daily-pulse", name: "Daily pulse", trigger: "At 8:00 AM, Monday through Friday", where: "#sales", owner: "Priya Shah", last: "Today 8:00 AM", ok: true },
  { id: "mtd-budget", name: "Month to date vs budget", trigger: "After the data refreshes", where: "#leadership", owner: "Maya Chen", last: "Today 6:12 AM", ok: true },
  { id: "returns-spike", name: "Returns above 8%", trigger: "After the data refreshes, if returns pass 8%", where: "Direct message", owner: "Sam Rivera", mine: true, last: "Didn't fire this week", ok: true },
  { id: "ads-weekly", name: "Ad spend weekly", trigger: "At 9:00 AM on Mondays", where: "Email · 3 people", owner: "Jordan Lee", last: "Nov 2 · Meta Ads data was stale", ok: false },
  { id: "bfcm", name: "BFCM hourly", trigger: "Every hour, Nov 27 to Dec 1", where: "#sales", owner: "Sam Rivera", mine: true, last: "Dec 1, 2025", paused: "Paused because BFCM 2025 was archived" },
];
