// PROTOTYPE: Sample data, schemas, versions, and personas for the Custom Apps Storybook prototype.
// All customer names, emails, orders, and notes are fictional Acme data.

export type PersonaId = "maya" | "sarah" | "sam";

export interface Persona {
  readonly id: PersonaId;
  readonly name: string;
  readonly email: string;
  readonly role: "editor" | "viewer";
  readonly roleLabel: string;
  readonly scopeLabel: string;
  readonly allowedRegions: readonly ("UK" | "US" | "EU")[];
  readonly canSeeEmail: boolean;
  readonly canEditApp: boolean;
  readonly canApproveActions: boolean;
}

export const PERSONAS: readonly Persona[] = [
  {
    id: "maya",
    name: "Maya Chen",
    email: "maya@acme.com",
    role: "editor",
    roleLabel: "Editor · Admin",
    scopeLabel: "All regions · Full PII",
    allowedRegions: ["UK", "US", "EU"],
    canSeeEmail: true,
    canEditApp: true,
    canApproveActions: true,
  },
  {
    id: "sarah",
    name: "Sarah Park",
    email: "sarah@acme.com",
    role: "editor",
    roleLabel: "Editor · Retention",
    scopeLabel: "All regions · Full PII",
    allowedRegions: ["UK", "US", "EU"],
    canSeeEmail: true,
    canEditApp: true,
    canApproveActions: true,
  },
  {
    id: "sam",
    name: "Sam Rivera",
    email: "sam@acme.com",
    role: "viewer",
    roleLabel: "Viewer · UK team",
    scopeLabel: "UK only · Masked email",
    allowedRegions: ["UK"],
    canSeeEmail: false,
    canEditApp: false,
    canApproveActions: false,
  },
];

export type StageId = "triage" | "outreach" | "awaiting_samples" | "follow_up" | "retained";

export interface StageDefinition {
  readonly id: StageId;
  readonly label: string;
  readonly tone: string;
  readonly addedInV2?: boolean;
}

export const STAGES: readonly StageDefinition[] = [
  { id: "triage", label: "Needs review", tone: "bg-neutral-bg text-neutral" },
  { id: "outreach", label: "Outreach sent", tone: "bg-info-bg text-info" },
  {
    id: "awaiting_samples",
    label: "Awaiting samples",
    tone: "bg-warning-bg text-warning",
    addedInV2: true,
  },
  { id: "follow_up", label: "Follow-up", tone: "bg-selected text-foreground" },
  { id: "retained", label: "Retained", tone: "bg-good-bg text-good" },
];

interface TimelineEvent {
  readonly id: string;
  readonly date: string;
  readonly kind: "order" | "email" | "refund";
  readonly title: string;
  readonly detail: string;
  readonly amount?: number;
}

export interface Customer {
  readonly id: string;
  readonly name: string;
  readonly company: string;
  readonly channel: "DTC" | "Wholesale";
  readonly region: "UK" | "US" | "EU";
  readonly email: string;
  readonly lifetimeRevenue: number;
  readonly orderCount: number;
  readonly daysSinceLastOrder: number;
  readonly emailSubscribed: boolean;
  readonly churnScore: number;
  readonly churnDrivers: readonly string[];
  readonly timeline: readonly TimelineEvent[];
}

export const CUSTOMERS: readonly Customer[] = [
  {
    id: "cust_101",
    name: "Claire Aldridge",
    company: "Aldridge Pantry",
    channel: "Wholesale",
    region: "UK",
    email: "claire@aldridgepantry.co.uk",
    lifetimeRevenue: 1420,
    orderCount: 6,
    daysSinceLastOrder: 112,
    emailSubscribed: true,
    churnScore: 0.78,
    churnDrivers: [
      "112 days since last order (usual cadence: 38 days)",
      "Opened winter catalog email twice without checkout",
      "Last order value dropped 28% vs. 6-month average",
    ],
    timeline: [
      {
        id: "ev_1",
        date: "2026-12-08",
        kind: "email",
        title: "Opened Winter Roast Restock",
        detail: "Klaviyo · clicked single-origin tins",
      },
      {
        id: "ev_2",
        date: "2026-08-28",
        kind: "order",
        title: "Order #AC-4812",
        detail: "12× House Blend 500g, 6× Decaf Tin",
        amount: 218,
      },
      {
        id: "ev_3",
        date: "2026-07-19",
        kind: "order",
        title: "Order #AC-4501",
        detail: "18× House Blend 500g, 6× Filter Pack",
        amount: 304,
      },
    ],
  },
  {
    id: "cust_102",
    name: "Owen Patel",
    company: "Northgate Roasters",
    channel: "Wholesale",
    region: "UK",
    email: "owen@northgateroasters.co.uk",
    lifetimeRevenue: 2890,
    orderCount: 11,
    daysSinceLastOrder: 96,
    emailSubscribed: true,
    churnScore: 0.71,
    churnDrivers: [
      "96 days since last order (usual cadence: 29 days)",
      "Requested seasonal sample box in October",
    ],
    timeline: [
      {
        id: "ev_4",
        date: "2026-11-29",
        kind: "email",
        title: "Clicked Wholesale Q1 Price List",
        detail: "Klaviyo · engaged with wholesale newsletter",
      },
      {
        id: "ev_5",
        date: "2026-09-13",
        kind: "order",
        title: "Order #AC-4902",
        detail: "24× Espresso Reserve 1kg",
        amount: 460,
      },
    ],
  },
  {
    id: "cust_103",
    name: "Hannah Lindqvist",
    company: "Fjord Bakery",
    channel: "Wholesale",
    region: "EU",
    email: "hannah@fjordbakery.se",
    lifetimeRevenue: 1960,
    orderCount: 8,
    daysSinceLastOrder: 104,
    emailSubscribed: true,
    churnScore: 0.74,
    churnDrivers: [
      "104 days since last order (usual cadence: 42 days)",
      "Shipping delay on previous EU freight order",
    ],
    timeline: [
      {
        id: "ev_6",
        date: "2026-09-05",
        kind: "order",
        title: "Order #AC-4867",
        detail: "16× Nordic Light Roast 1kg",
        amount: 342,
      },
      {
        id: "ev_7",
        date: "2026-09-11",
        kind: "refund",
        title: "Partial freight credit",
        detail: "Customs hold compensation",
        amount: -35,
      },
    ],
  },
  {
    id: "cust_104",
    name: "Marcus Holloway",
    company: "Direct customer",
    channel: "DTC",
    region: "US",
    email: "m.holloway@example.com",
    lifetimeRevenue: 840,
    orderCount: 5,
    daysSinceLastOrder: 121,
    emailSubscribed: true,
    churnScore: 0.82,
    churnDrivers: [
      "121 days since last order",
      "Paused bi-weekly subscription in August",
    ],
    timeline: [
      {
        id: "ev_8",
        date: "2026-08-19",
        kind: "order",
        title: "Order #AC-4720",
        detail: "4× Tasting Flight, 1× Ceramic Pour-Over",
        amount: 168,
      },
    ],
  },
  {
    id: "cust_105",
    name: "Priya Subramanian",
    company: "Loom & Mug",
    channel: "Wholesale",
    region: "UK",
    email: "priya@loomandmug.co.uk",
    lifetimeRevenue: 3410,
    orderCount: 14,
    daysSinceLastOrder: 22,
    emailSubscribed: true,
    churnScore: 0.14,
    churnDrivers: ["Consistent monthly cadence", "High email engagement (78% open rate)"],
    timeline: [
      {
        id: "ev_9",
        date: "2026-11-26",
        kind: "order",
        title: "Order #AC-5410",
        detail: "30× House Blend 500g, 12× Cold Brew Kit",
        amount: 512,
      },
    ],
  },
  {
    id: "cust_106",
    name: "Daniel Kowalski",
    company: "Direct customer",
    channel: "DTC",
    region: "EU",
    email: "d.kowalski@example.de",
    lifetimeRevenue: 690,
    orderCount: 4,
    daysSinceLastOrder: 98,
    emailSubscribed: false,
    churnScore: 0.68,
    churnDrivers: [
      "98 days since last order",
      "Unsubscribed from promotional email (transactional only)",
    ],
    timeline: [
      {
        id: "ev_10",
        date: "2026-09-11",
        kind: "order",
        title: "Order #AC-4890",
        detail: "6× Espresso Reserve 500g",
        amount: 144,
      },
    ],
  },
  {
    id: "cust_107",
    name: "Tessa Morrison",
    company: "Harbour Goods",
    channel: "Wholesale",
    region: "UK",
    email: "tessa@harbourgoods.co.uk",
    lifetimeRevenue: 1180,
    orderCount: 5,
    daysSinceLastOrder: 134,
    emailSubscribed: true,
    churnScore: 0.85,
    churnDrivers: [
      "134 days since last order",
      "Missed autumn restock window",
    ],
    timeline: [
      {
        id: "ev_11",
        date: "2026-08-06",
        kind: "order",
        title: "Order #AC-4618",
        detail: "10× Coastal Blend 1kg",
        amount: 245,
      },
    ],
  },
  {
    id: "cust_108",
    name: "Elena Morales",
    company: "Solstice Cafe",
    channel: "Wholesale",
    region: "US",
    email: "elena@solsticecafe.com",
    lifetimeRevenue: 4120,
    orderCount: 16,
    daysSinceLastOrder: 92,
    emailSubscribed: true,
    churnScore: 0.66,
    churnDrivers: [
      "92 days since last order (usual cadence: 24 days)",
      "Mentioned evaluating a local decaf supplier",
    ],
    timeline: [
      {
        id: "ev_12",
        date: "2026-09-17",
        kind: "order",
        title: "Order #AC-4951",
        detail: "36× House Blend 1kg, 8× Decaf 1kg",
        amount: 680,
      },
    ],
  },
  {
    id: "cust_109",
    name: "Gareth Davies",
    company: "Direct customer",
    channel: "DTC",
    region: "UK",
    email: "gareth.davies@example.co.uk",
    lifetimeRevenue: 530,
    orderCount: 3,
    daysSinceLastOrder: 108,
    emailSubscribed: true,
    churnScore: 0.62,
    churnDrivers: ["108 days since last order", "Bought gift bundle last summer"],
    timeline: [
      {
        id: "ev_13",
        date: "2026-09-01",
        kind: "order",
        title: "Order #AC-4834",
        detail: "3× Single-Origin Trio",
        amount: 165,
      },
    ],
  },
  {
    id: "cust_110",
    name: "Nadia Benali",
    company: "Atelier Grain",
    channel: "Wholesale",
    region: "EU",
    email: "nadia@ateliergrain.fr",
    lifetimeRevenue: 2240,
    orderCount: 9,
    daysSinceLastOrder: 18,
    emailSubscribed: true,
    churnScore: 0.11,
    churnDrivers: ["Ordered 18 days ago", "Expanded SKU mix this quarter"],
    timeline: [
      {
        id: "ev_14",
        date: "2026-11-30",
        kind: "order",
        title: "Order #AC-5448",
        detail: "20× Filter Reserve 500g",
        amount: 390,
      },
    ],
  },
  {
    id: "cust_111",
    name: "Benito Alvarez",
    company: "Direct customer",
    channel: "DTC",
    region: "US",
    email: "b.alvarez@example.com",
    lifetimeRevenue: 1120,
    orderCount: 7,
    daysSinceLastOrder: 115,
    emailSubscribed: true,
    churnScore: 0.76,
    churnDrivers: ["115 days since last order", "No clicks on last 4 campaigns"],
    timeline: [
      {
        id: "ev_15",
        date: "2026-08-25",
        kind: "order",
        title: "Order #AC-4788",
        detail: "4× Espresso Reserve 1kg",
        amount: 192,
      },
    ],
  },
  {
    id: "cust_112",
    name: "Sienna Brooks",
    company: "Brooks & Co.",
    channel: "Wholesale",
    region: "US",
    email: "sienna@brooksandco.com",
    lifetimeRevenue: 365,
    orderCount: 2,
    daysSinceLastOrder: 47,
    emailSubscribed: true,
    churnScore: 0.29,
    churnDrivers: ["New wholesale account · second order due soon"],
    timeline: [
      {
        id: "ev_16",
        date: "2026-11-01",
        kind: "order",
        title: "Order #AC-5299",
        detail: "8× Starter Pack",
        amount: 195,
      },
    ],
  },
];

export interface CustomerNote {
  readonly id: string;
  readonly customerId: string;
  readonly authorName: string;
  readonly authorEmail: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface CustomerAssignment {
  readonly customerId: string;
  readonly assignedTo: string;
  readonly stage: StageId;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export type RuleField =
  | "lifetimeRevenue"
  | "daysSinceLastOrder"
  | "orderCount"
  | "emailSubscribed"
  | "channel"
  | "region"
  | "stage";

export type RuleOperator = "gt" | "lt" | "eq";

export interface SegmentCondition {
  readonly id: string;
  readonly field: RuleField;
  readonly operator: RuleOperator;
  readonly value: string;
}

export interface SegmentGroup {
  readonly id: string;
  readonly combinator: "AND" | "OR";
  readonly conditions: readonly SegmentCondition[];
}

export interface SavedSegment {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly ownerName: string;
  readonly ownerEmail: string;
  readonly updatedAt: string;
  readonly rootCombinator: "AND" | "OR";
  readonly groups: readonly SegmentGroup[];
}

export const INITIAL_NOTES: readonly CustomerNote[] = [
  {
    id: "note_1",
    customerId: "cust_101",
    authorName: "Sarah Park",
    authorEmail: "sarah@acme.com",
    body: "Spoke with Claire — she wants to taste the new Ethiopian single-origin before committing to Q1 tins.",
    createdAt: "2026-12-16 14:20",
  },
  {
    id: "note_2",
    customerId: "cust_102",
    authorName: "Maya Chen",
    authorEmail: "maya@acme.com",
    body: "Offered 8% loyalty rebate on 20kg+ restock. Waiting on Owen's roasting schedule.",
    createdAt: "2026-12-17 09:45",
  },
  {
    id: "note_3",
    customerId: "cust_108",
    authorName: "Sarah Park",
    authorEmail: "sarah@acme.com",
    body: "Sending decaf roast samples next Tuesday so Solstice stays on a single supplier.",
    createdAt: "2026-12-17 16:10",
  },
  {
    id: "note_4",
    customerId: "cust_107",
    authorName: "Sam Rivera",
    authorEmail: "sam@acme.com",
    body: "Harbour Goods reopened their second coastal kiosk — good window for a check-in call.",
    createdAt: "2026-12-18 10:05",
  },
];

export const INITIAL_ASSIGNMENTS: Record<string, CustomerAssignment> = {
  cust_101: {
    customerId: "cust_101",
    assignedTo: "Sarah Park",
    stage: "outreach",
    updatedAt: "2026-12-16 14:22",
    updatedBy: "sarah@acme.com",
  },
  cust_102: {
    customerId: "cust_102",
    assignedTo: "Maya Chen",
    stage: "follow_up",
    updatedAt: "2026-12-17 09:46",
    updatedBy: "maya@acme.com",
  },
  cust_103: {
    customerId: "cust_103",
    assignedTo: "Sarah Park",
    stage: "triage",
    updatedAt: "2026-12-15 11:30",
    updatedBy: "sarah@acme.com",
  },
  cust_104: {
    customerId: "cust_104",
    assignedTo: "Sarah Park",
    stage: "triage",
    updatedAt: "2026-12-14 15:00",
    updatedBy: "maya@acme.com",
  },
  cust_105: {
    customerId: "cust_105",
    assignedTo: "Sam Rivera",
    stage: "retained",
    updatedAt: "2026-12-10 13:15",
    updatedBy: "sam@acme.com",
  },
  cust_106: {
    customerId: "cust_106",
    assignedTo: "Unassigned",
    stage: "triage",
    updatedAt: "2026-12-12 08:40",
    updatedBy: "maya@acme.com",
  },
  cust_107: {
    customerId: "cust_107",
    assignedTo: "Sam Rivera",
    stage: "outreach",
    updatedAt: "2026-12-18 10:06",
    updatedBy: "sam@acme.com",
  },
  cust_108: {
    customerId: "cust_108",
    assignedTo: "Sarah Park",
    stage: "follow_up",
    updatedAt: "2026-12-17 16:12",
    updatedBy: "sarah@acme.com",
  },
  cust_109: {
    customerId: "cust_109",
    assignedTo: "Sam Rivera",
    stage: "triage",
    updatedAt: "2026-12-11 17:00",
    updatedBy: "sam@acme.com",
  },
  cust_110: {
    customerId: "cust_110",
    assignedTo: "Maya Chen",
    stage: "retained",
    updatedAt: "2026-12-09 12:00",
    updatedBy: "maya@acme.com",
  },
  cust_111: {
    customerId: "cust_111",
    assignedTo: "Sarah Park",
    stage: "outreach",
    updatedAt: "2026-12-16 11:05",
    updatedBy: "sarah@acme.com",
  },
  cust_112: {
    customerId: "cust_112",
    assignedTo: "Maya Chen",
    stage: "follow_up",
    updatedAt: "2026-12-15 16:40",
    updatedBy: "maya@acme.com",
  },
};

export const INITIAL_SEGMENTS: readonly SavedSegment[] = [
  {
    id: "seg_vip_risk",
    name: "VIP customers at risk",
    description: "Over £500 lifetime revenue, no order in 90+ days, at least 3 orders, and subscribed.",
    ownerName: "Maya Chen",
    ownerEmail: "maya@acme.com",
    updatedAt: "2026-12-17 11:15",
    rootCombinator: "AND",
    groups: [
      {
        id: "grp_value",
        combinator: "AND",
        conditions: [
          { id: "c1", field: "lifetimeRevenue", operator: "gt", value: "500" },
          { id: "c2", field: "orderCount", operator: "gt", value: "2" },
        ],
      },
      {
        id: "grp_recency",
        combinator: "AND",
        conditions: [
          { id: "c3", field: "daysSinceLastOrder", operator: "gt", value: "90" },
          { id: "c4", field: "emailSubscribed", operator: "eq", value: "true" },
        ],
      },
    ],
  },
  {
    id: "seg_wholesale_quiet",
    name: "Quiet wholesale accounts",
    description: "Wholesale buyers with £1,000+ lifetime revenue or 90+ days quiet.",
    ownerName: "Sarah Park",
    ownerEmail: "sarah@acme.com",
    updatedAt: "2026-12-18 08:30",
    rootCombinator: "AND",
    groups: [
      {
        id: "grp_ch",
        combinator: "AND",
        conditions: [{ id: "c5", field: "channel", operator: "eq", value: "Wholesale" }],
      },
      {
        id: "grp_sig",
        combinator: "OR",
        conditions: [
          { id: "c6", field: "daysSinceLastOrder", operator: "gt", value: "90" },
          { id: "c7", field: "lifetimeRevenue", operator: "gt", value: "2500" },
        ],
      },
    ],
  },
];

export const OWNERS = ["Sarah Park", "Maya Chen", "Sam Rivera", "Unassigned"] as const;

export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}

export function formatGBP(amount: number): string {
  return `£${amount.toLocaleString("en-GB")}`;
}

function evaluateCondition(
  customer: Customer,
  assignment: CustomerAssignment | undefined,
  condition: SegmentCondition,
): boolean {
  const numericValue = Number(condition.value);
  switch (condition.field) {
    case "lifetimeRevenue":
      return condition.operator === "gt"
        ? customer.lifetimeRevenue > numericValue
        : condition.operator === "lt"
          ? customer.lifetimeRevenue < numericValue
          : customer.lifetimeRevenue === numericValue;
    case "daysSinceLastOrder":
      return condition.operator === "gt"
        ? customer.daysSinceLastOrder > numericValue
        : condition.operator === "lt"
          ? customer.daysSinceLastOrder < numericValue
          : customer.daysSinceLastOrder === numericValue;
    case "orderCount":
      return condition.operator === "gt"
        ? customer.orderCount > numericValue
        : condition.operator === "lt"
          ? customer.orderCount < numericValue
          : customer.orderCount === numericValue;
    case "emailSubscribed":
      return String(customer.emailSubscribed) === condition.value;
    case "channel":
      return customer.channel === condition.value;
    case "region":
      return customer.region === condition.value;
    case "stage":
      return (assignment?.stage ?? "triage") === condition.value;
  }
}

export function evaluateSegment(
  customers: readonly Customer[],
  assignments: Readonly<Record<string, CustomerAssignment>>,
  rootCombinator: "AND" | "OR",
  groups: readonly SegmentGroup[],
): Customer[] {
  if (groups.length === 0) {
    return [...customers];
  }
  return customers.filter((customer) => {
    const groupResults = groups.map((group) => {
      if (group.conditions.length === 0) {
        return true;
      }
      const condResults = group.conditions.map((cond) =>
        evaluateCondition(customer, assignments[customer.id], cond),
      );
      return group.combinator === "AND"
        ? condResults.every(Boolean)
        : condResults.some(Boolean);
    });
    return rootCombinator === "AND"
      ? groupResults.every(Boolean)
      : groupResults.some(Boolean);
  });
}

export interface AppVersion {
  readonly version: number;
  readonly label: string;
  readonly summary: string;
  readonly author: string;
  readonly timestamp: string;
  readonly hasWholesaleKanban: boolean;
  readonly filesChanged: readonly string[];
  readonly migrationNote: string;
}

export const VERSION_HISTORY: readonly AppVersion[] = [
  {
    version: 1,
    label: "v1",
    summary: "Initial Retention CRM: customer directory, notes, assignments, Python churn score, and visual segment builder.",
    author: "Maya Chen",
    timestamp: "Dec 16, 2026 · 3:14 PM",
    hasWholesaleKanban: false,
    filesChanged: [
      "app.yaml",
      "src/App.tsx",
      "src/CustomerProfile.tsx",
      "src/SegmentBuilder.tsx",
      "functions/churn_score.py",
      "tables/notes.yaml",
      "tables/assignments.yaml",
      "tables/segments.yaml",
    ],
    migrationNote: "Created 3 app tables (customer_notes, customer_assignments, segments).",
  },
  {
    version: 2,
    label: "v2",
    summary: "Added Wholesale Kanban board view and the 'Awaiting samples' follow-up stage.",
    author: "Sarah Park",
    timestamp: "Dec 18, 2026 · 10:42 AM",
    hasWholesaleKanban: true,
    filesChanged: [
      "src/App.tsx",
      "src/WholesaleBoard.tsx",
      "tables/assignments.yaml (+stage: awaiting_samples)",
    ],
    migrationNote: "Additive enum change on customer_assignments.stage. Existing rows untouched.",
  },
];

export interface CapabilityManifest {
  readonly datasetsRead: readonly { readonly name: string; readonly note: string }[];
  readonly tables: readonly {
    readonly name: string;
    readonly mode: "read + write";
    readonly key: string;
    readonly addedInV2?: string;
  }[];
  readonly pythonFunctions: readonly {
    readonly name: string;
    readonly runtime: string;
    readonly note: string;
  }[];
  readonly permittedActions: readonly {
    readonly command: string;
    readonly approval: "Always confirm in Dipper" | "Direct";
    readonly note: string;
  }[];
}

export const CAPABILITIES: CapabilityManifest = {
  datasetsRead: [
    { name: "customers.directory", note: "Row-scoped by viewer's region and PII policy" },
    { name: "orders.history", note: "Governed Cube dataset · read-only" },
    { name: "klaviyo.engagement", note: "Inbound engagement events · read-only" },
  ],
  tables: [
    { name: "customer_notes", mode: "read + write", key: "customer_id (stable ID)" },
    {
      name: "customer_assignments",
      mode: "read + write",
      key: "customer_id (stable ID)",
      addedInV2: "+ stage value 'awaiting_samples'",
    },
    { name: "segments", mode: "read + write", key: "segment_id (rule JSON)" },
  ],
  pythonFunctions: [
    {
      name: "functions/churn_score.py",
      runtime: "Isolated Python · 2 CPU / 2 GB · no network",
      note: "Computes recency & cadence risk estimate (labeled Analysis)",
    },
  ],
  permittedActions: [
    {
      command: "app.create_report",
      approval: "Always confirm in Dipper",
      note: "Generates a governed weekly retention report from segment counts",
    },
    {
      command: "model.propose",
      approval: "Always confirm in Dipper",
      note: "Opens a reviewed PR to schedule churn_score.py nightly",
    },
  ],
};

export const BFCM_CAPABILITIES: CapabilityManifest = {
  datasetsRead: [
    { name: "orders.bfcm_2025", note: "Historical BFCM orders & discounts · region-scoped" },
    { name: "inventory.sku_cover", note: "Current warehouse unit stock · read-only" },
    { name: "marketing.paid_spend", note: "Meta & Google ad spend baseline · read-only" },
  ],
  tables: [
    { name: "bfcm_scenarios", mode: "read + write", key: "scenario_id (parameters JSON)" },
  ],
  pythonFunctions: [
    {
      name: "functions/simulate_bfcm.py",
      runtime: "Isolated Python · NumPy · 2 CPU / 2 GB · no network",
      note: "Runs 10,000-trial Monte Carlo profit simulation (labeled Analysis)",
    },
  ],
  permittedActions: [
    {
      command: "app.create_report",
      approval: "Always confirm in Dipper",
      note: "Publishes an executive BFCM margin briefing to the finance workspace",
    },
    {
      command: "model.propose",
      approval: "Always confirm in Dipper",
      note: "Opens a reviewed PR to schedule simulate_bfcm.py daily during BFCM",
    },
  ],
};

export interface HostActionRequest {
  readonly command: "app.create_report" | "model.propose";
  readonly title: string;
  readonly summary: string;
  readonly payload: Readonly<Record<string, string | number>>;
  readonly consequence: string;
}

export interface ChatTurn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly toolNote?: string;
  readonly artifactCard?: {
    readonly title: string;
    readonly subtitle: string;
    readonly badge: string;
  };
}

export const CHAT_SCRIPT_STEPS: readonly {
  readonly step: number;
  readonly label: string;
  readonly prompt: string;
  readonly turns: readonly ChatTurn[];
  readonly previewState: "analysis" | "interactive" | "stateful";
}[] = [
  {
    step: 1,
    label: "1. Start with analysis",
    prompt: "Which high-value customers haven't ordered in 90 days?",
    previewState: "analysis",
    turns: [
      {
        id: "t1",
        role: "user",
        text: "Which high-value customers haven't ordered in 90 days?",
      },
      {
        id: "t2",
        role: "assistant",
        toolNote: "Queried customers.directory & orders.history (12 accounts evaluated)",
        text: "Seven customers with over £500 in lifetime revenue haven't placed an order in 90+ days (£12,950 historical LTV). Five of the seven are wholesale accounts led by Solstice Cafe (£4,120) and Northgate Roasters (£2,890).",
      },
    ],
  },
  {
    step: 2,
    label: "2. Make it interactive",
    prompt: "Build our retention team a customer directory with purchase history and a visual segment builder so we can test rules live.",
    previewState: "interactive",
    turns: [
      {
        id: "t1",
        role: "user",
        text: "Which high-value customers haven't ordered in 90 days?",
      },
      {
        id: "t2",
        role: "assistant",
        toolNote: "Queried customers.directory & orders.history",
        text: "Seven customers with over £500 in lifetime revenue haven't placed an order in 90+ days (£12,950 historical LTV).",
      },
      {
        id: "t3",
        role: "user",
        text: "Build our retention team a customer directory with purchase history and a visual segment builder so we can test rules live.",
      },
      {
        id: "t4",
        role: "assistant",
        toolNote: "Built isolated preview · React + TanStack Table + functions/churn_score.py",
        text: "I opened a working preview beside chat. Search customers, open any profile to inspect order & Klaviyo timelines and run the Python churn estimate, or switch to Segments to test AND/OR rules with live counts.",
        artifactCard: {
          title: "Retention CRM",
          subtitle: "Interactive preview · read-only governed data",
          badge: "Preview",
        },
      },
    ],
  },
  {
    step: 3,
    label: "3. Add shared state",
    prompt: "Let the team save notes, assign owners, and save segments so we can reopen them next week.",
    previewState: "stateful",
    turns: [
      {
        id: "t1",
        role: "user",
        text: "Which high-value customers haven't ordered in 90 days?",
      },
      {
        id: "t2",
        role: "assistant",
        toolNote: "Queried customers.directory & orders.history",
        text: "Seven customers with over £500 in lifetime revenue haven't placed an order in 90+ days (£12,950 historical LTV).",
      },
      {
        id: "t3",
        role: "user",
        text: "Build our retention team a customer directory with purchase history and a visual segment builder so we can test rules live.",
      },
      {
        id: "t4",
        role: "assistant",
        toolNote: "Built isolated preview · React + functions/churn_score.py",
        text: "I opened a working preview beside chat with customer timelines and a live segment builder.",
      },
      {
        id: "t5",
        role: "user",
        text: "Let the team save notes, assign owners, and save segments so we can reopen them next week.",
      },
      {
        id: "t6",
        role: "assistant",
        toolNote: "Added tables/notes.yaml, tables/assignments.yaml, tables/segments.yaml (draft scratch DB)",
        text: "Added three Dipper-managed tables keyed by stable customer_id. Try adding a note, changing an owner, or saving a segment in the preview — edits stay in isolated draft storage until you save & publish for the retention team.",
        artifactCard: {
          title: "Retention CRM",
          subtitle: "3 managed tables · Ready to save as a shared app",
          badge: "Stateful preview",
        },
      },
    ],
  },
];
