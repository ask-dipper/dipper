// Offline sample data for the Phone PWA Storybook prototype (Acme DTC brand).

export type PeriodKey = "7d" | "30d";

export interface PhoneMetric {
  readonly id: string;
  readonly title: string;
  readonly unit: string;
  readonly byPeriod: Readonly<
    Record<
      PeriodKey,
      {
        readonly value: string;
        readonly delta: string;
        readonly direction: "up" | "down";
        readonly sentiment: "good" | "bad" | "neutral";
        readonly comparison: string;
        readonly current: readonly number[];
        readonly previous: readonly number[];
        readonly whyAnswer: string;
        readonly whyBreakdown: readonly { readonly label: string; readonly value: string; readonly change: string }[];
      }
    >
  >;
}

export interface PhoneInboxItem {
  readonly id: string;
  readonly section: "needs_you" | "today" | "earlier";
  readonly kind: "approval" | "question" | "alert" | "report";
  readonly title: string;
  readonly summary: string;
  readonly when: string;
  readonly unread: boolean;
  readonly requester?: string;
  readonly command?: string;
  readonly commandTarget?: string;
  readonly impact?: string;
  readonly detailBody: string;
}

export interface PhoneSkill {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly description: string;
  readonly prompt: string;
  readonly reply: string;
  readonly replyRows?: readonly { readonly label: string; readonly value: string; readonly change: string }[];
}

export interface ChatTurn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly asOf?: string;
  readonly cardTitle?: string;
  readonly rows?: readonly { readonly label: string; readonly value: string; readonly change: string }[];
}

export const PERIOD_LABELS: Readonly<Record<PeriodKey, string>> = {
  "7d": "7 days",
  "30d": "30 days",
};

export const PHONE_METRICS: readonly PhoneMetric[] = [
  {
    id: "net_revenue",
    title: "Net revenue",
    unit: "currency",
    byPeriod: {
      "7d": {
        value: "$42,810",
        delta: "11.4%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 7d",
        current: [5410, 5890, 6120, 6050, 6680, 6240, 6420],
        previous: [5100, 5320, 5490, 5610, 5780, 5590, 5540],
        whyAnswer:
          "7-day net revenue reached $42,810 (+11.4%), driven by stronger order volume (+8.2%) and slightly higher AOV ($88.09).",
        whyBreakdown: [
          { label: "Online store", value: "$36,940", change: "+12.8%" },
          { label: "Wholesale", value: "$5,870", change: "+3.4%" },
        ],
      },
      "30d": {
        value: "$184,300",
        delta: "14.1%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 30d",
        current: [38200, 41900, 44100, 46800, 45200, 48100],
        previous: [35100, 36900, 38400, 39900, 40500, 41800],
        whyAnswer:
          "30-day net revenue is up 14.1% to $184,300, with the biggest lift coming from outer layers and repeat buyers.",
        whyBreakdown: [
          { label: "Outerwear", value: "$74,200", change: "+21%" },
          { label: "Base layers", value: "$61,900", change: "+11%" },
          { label: "Accessories", value: "$48,200", change: "+8%" },
        ],
      },
    },
  },
  {
    id: "mer",
    title: "MER",
    unit: "ratio",
    byPeriod: {
      "7d": {
        value: "3.4x",
        delta: "6.1%",
        direction: "down",
        sentiment: "bad",
        comparison: "vs prior 7d",
        current: [3.7, 3.6, 3.6, 3.5, 3.4, 3.4, 3.4],
        previous: [3.6, 3.6, 3.7, 3.6, 3.6, 3.7, 3.6],
        whyAnswer:
          "7-day MER slipped 6.1% to 3.4x (below your 3.5x target). Paid spend rose 19% on Meta Prospecting after Thursday's budget bump, with CPA up 24%.",
        whyBreakdown: [
          { label: "Meta Prospecting", value: "$7,920 spend", change: "CPA +24%" },
          { label: "Google Shopping", value: "$3,180 spend", change: "CPA -4%" },
          { label: "Meta Retargeting", value: "$1,490 spend", change: "CPA +3%" },
        ],
      },
      "30d": {
        value: "3.6x",
        delta: "2.7%",
        direction: "down",
        sentiment: "bad",
        comparison: "vs prior 30d",
        current: [3.8, 3.7, 3.7, 3.6, 3.6, 3.6],
        previous: [3.7, 3.7, 3.8, 3.7, 3.7, 3.7],
        whyAnswer:
          "30-day MER is 3.6x (-2.7%), still above the 3.5x floor, with most pressure concentrated in the past 5 days.",
        whyBreakdown: [
          { label: "Meta Ads", value: "$34,100 spend", change: "ROAS 2.4x" },
          { label: "Google Ads", value: "$17,100 spend", change: "ROAS 4.8x" },
        ],
      },
    },
  },
  {
    id: "orders",
    title: "Orders",
    unit: "count",
    byPeriod: {
      "7d": {
        value: "486",
        delta: "8.2%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 7d",
        current: [62, 67, 71, 68, 75, 69, 74],
        previous: [59, 61, 65, 64, 68, 66, 66],
        whyAnswer: "486 orders in the last 7 days (+8.2%), with Friday peaking at 75 orders.",
        whyBreakdown: [
          { label: "First-time buyers", value: "320", change: "+6.7%" },
          { label: "Returning buyers", value: "166", change: "+11.4%" },
        ],
      },
      "30d": {
        value: "2,104",
        delta: "10.5%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 30d",
        current: [430, 470, 495, 520, 510, 540],
        previous: [395, 415, 435, 455, 465, 480],
        whyAnswer: "2,104 orders over 30 days (+10.5%), driven by steady traffic growth.",
        whyBreakdown: [
          { label: "Online store", value: "2,068", change: "+10.8%" },
          { label: "Wholesale", value: "36", change: "-2.7%" },
        ],
      },
    },
  },
  {
    id: "repeat_rate",
    title: "Repeat rate",
    unit: "percent",
    byPeriod: {
      "7d": {
        value: "34.2%",
        delta: "2.8%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 7d",
        current: [31.5, 32.1, 33.0, 33.4, 34.0, 34.1, 34.2],
        previous: [31.2, 31.4, 31.1, 31.6, 31.5, 31.3, 31.4],
        whyAnswer: "7-day repeat rate climbed 2.8 pts to 34.2%, led by Q3 buyers coming back for outerwear.",
        whyBreakdown: [
          { label: "60-day cohort", value: "19.4%", change: "+3.2 pts" },
          { label: "90-day cohort", value: "27.8%", change: "+1.9 pts" },
        ],
      },
      "30d": {
        value: "32.9%",
        delta: "1.5%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 30d",
        current: [31.2, 31.5, 31.9, 32.3, 32.6, 32.9],
        previous: [31.1, 31.2, 31.4, 31.3, 31.5, 31.4],
        whyAnswer: "30-day repeat rate is up 1.5 pts to 32.9%.",
        whyBreakdown: [
          { label: "2nd order", value: "21.4%", change: "+1.1 pts" },
          { label: "3+ orders", value: "11.5%", change: "+0.4 pts" },
        ],
      },
    },
  },
  {
    id: "aov",
    title: "AOV",
    unit: "currency",
    byPeriod: {
      "7d": {
        value: "$88.09",
        delta: "2.9%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 7d",
        current: [85.2, 86.4, 87.1, 87.8, 89.1, 88.4, 88.09],
        previous: [85.1, 85.4, 85.9, 85.6, 85.8, 85.5, 85.6],
        whyAnswer: "AOV rose 2.9% to $88.09 as more shoppers hit the $100 free-shipping threshold.",
        whyBreakdown: [
          { label: "Orders >= $100", value: "38%", change: "+4 pts" },
          { label: "Avg items / order", value: "1.72", change: "+0.08" },
        ],
      },
      "30d": {
        value: "$87.60",
        delta: "3.2%",
        direction: "up",
        sentiment: "good",
        comparison: "vs prior 30d",
        current: [84.9, 85.4, 86.1, 86.8, 87.2, 87.6],
        previous: [84.5, 84.7, 84.8, 84.9, 84.8, 84.9],
        whyAnswer: "30-day AOV is $87.60 (+3.2%).",
        whyBreakdown: [
          { label: "Bundles", value: "$128 avg", change: "+6%" },
          { label: "Non-bundles", value: "$79 avg", change: "+2%" },
        ],
      },
    },
  },
];

export const INITIAL_INBOX: readonly PhoneInboxItem[] = [
  {
    id: "req-shopify-refresh",
    section: "needs_you",
    kind: "approval",
    title: "Run Shopify Orders catch-up load",
    summary: "Priya asked to run the nightly catch-up now so today's restock orders appear before the 10 AM standup.",
    when: "12m ago",
    unread: true,
    requester: "Priya Patel",
    command: "load.start",
    commandTarget: "shopify_orders (Nightly catch-up)",
    impact: "Starts 1 Dagster run (~3 min). Read-only to Shopify; refreshes warehouse orders table.",
    detailBody:
      "Priya requested an immediate run of Shopify Orders so the morning restock campaign shows up in dashboards before standup.",
  },
  {
    id: "routine-meta-cpa",
    section: "needs_you",
    kind: "question",
    title: "Weekly sales digest has a follow-up",
    summary: "Meta Prospecting CPA jumped 24% since Thursday. Want me to check creative fatigue vs. audience overlap?",
    when: "42m ago",
    unread: true,
    detailBody:
      "Your Weekly sales digest noticed Meta Prospecting CPA rose from $31.20 to $38.70 after Thursday's budget increase. Reply to check whether the drop is creative fatigue or audience overlap.",
  },
  {
    id: "alert-mer-floor",
    section: "today",
    kind: "alert",
    title: "MER dipped below 3.5x",
    summary: "7-day MER hit 3.4x (threshold 3.5x). Paid social spend is up 19% while revenue is up 11%.",
    when: "6:15 AM",
    unread: true,
    detailBody:
      "Alert triggered at 6:15 AM after the nightly refresh. 7-day MER is 3.4x against your 3.5x threshold. Net revenue is healthy (+11.4%), so the squeeze is entirely on Meta Prospecting spend.",
  },
  {
    id: "report-morning-pulse",
    section: "today",
    kind: "report",
    title: "Morning pulse · Dec 28",
    summary: "Yesterday closed at $6,240 net revenue (+11.6% vs prior Sun). Trail Hoodie (S) has 6 days of cover left.",
    when: "6:05 AM",
    unread: false,
    detailBody:
      "Yesterday finished at $6,240 net revenue on 69 orders ($90.43 AOV). Returning customers made up 36% of orders. Inventory watch: Trail Hoodie (S) is down to 18 units (~6 days of cover).",
  },
  {
    id: "report-friday-close",
    section: "earlier",
    kind: "report",
    title: "Weekly review · Week 51",
    summary: "Net revenue $41.9k (+9.8%), MER 3.6x, top SKU Trail Hoodie Slate.",
    when: "Fri",
    unread: false,
    detailBody:
      "Week 51 closed ahead of plan at $41,920 net revenue (+9.8% WoW) with MER holding at 3.6x. Email drove 28% of total sales.",
  },
];

export const PHONE_SKILLS: readonly PhoneSkill[] = [
  {
    id: "weekly-review",
    label: "Weekly review",
    command: "/weekly-review",
    description: "Revenue, MER, and top movers for the past 7 days",
    prompt: "/weekly-review",
    reply:
      "Here's your 7-day snapshot for Acme: net revenue is up 11.4% to $42,810, but MER slipped to 3.4x after Meta Prospecting scaled on Thursday.",
    replyRows: [
      { label: "Net revenue", value: "$42,810", change: "+11.4%" },
      { label: "Orders", value: "486", change: "+8.2%" },
      { label: "MER", value: "3.4x", change: "-6.1%" },
      { label: "Repeat rate", value: "34.2%", change: "+2.8 pts" },
    ],
  },
  {
    id: "unusual",
    label: "Anything unusual?",
    command: "Check anomalies",
    description: "Scan metrics and channels for outliers today",
    prompt: "Anything unusual in the numbers today?",
    reply:
      "Two things stand out today: repeat rate jumped to 39.2% from the restock email, and Meta Prospecting CPA is 24% above its 14-day baseline.",
    replyRows: [
      { label: "Repeat rate", value: "39.2%", change: "+4.1 pts" },
      { label: "Meta Prospecting CPA", value: "$38.70", change: "+24.0%" },
    ],
  },
  {
    id: "inventory-watch",
    label: "Low stock check",
    command: "/low-stock",
    description: "SKUs under 10 days of cover",
    prompt: "Which SKUs have less than 10 days of cover?",
    reply:
      "Three SKUs are under 10 days of cover at the last 14 days' run rate. Trail Hoodie (S) will run out first.",
    replyRows: [
      { label: "Trail Hoodie · S", value: "18 left", change: "6 days" },
      { label: "Merino Tee · M", value: "31 left", change: "8 days" },
      { label: "Camp Beanie · OS", value: "24 left", change: "9 days" },
    ],
  },
];

export const INITIAL_CHAT: readonly ChatTurn[] = [
  {
    id: "turn-1",
    role: "user",
    text: "How is the restock email doing so far today?",
  },
  {
    id: "turn-2",
    role: "assistant",
    text: "Strong start — Klaviyo has driven $2,190 in net revenue across 25 orders since 8:00 AM (+38% vs last Monday's send), lifting today's repeat rate to 39.2%.",
    asOf: "As of 6:00 AM · live email",
    cardTitle: "Today's net revenue by channel",
    rows: [
      { label: "Direct / Organic", value: "$2,410", change: "+6%" },
      { label: "Email (Klaviyo)", value: "$2,190", change: "+38%" },
      { label: "Paid Social", value: "$1,820", change: "-5%" },
    ],
  },
];
