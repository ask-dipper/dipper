// A made-up Acme conversation that runs longer than the window and holds a wide cube preview, for
// stories of the chat as a full page.
import type { CubePreviewResult } from "@dipper/core/browser";
import type { ConversationDetail, HistoryItem } from "@dipper/agent/browser";

const NAMES = [
  "Actual revenue",
  "Forecast revenue",
  "Revenue variance vs plan",
  "Actual orders",
  "Forecast orders",
  "Order variance vs plan",
  "Actual paid media spend",
  "Planned paid media spend",
  "Paid media spend variance vs plan",
];
const SPLITS = [
  "Market",
  "Sales calendar campaign",
  "Scheduled offer",
  "Campaign type",
  "Forecast source",
  "Channel",
  "Region",
];

const slug = (title: string): string => title.toLowerCase().replaceAll(" ", "_");
const metric = (title: string): string => `sales_calendar.${slug(title)}`;
const COLUMNS = NAMES.map((title) => ({
  name: metric(title),
  title: `Sales calendar ${title.toLowerCase()}`,
  shortTitle: title,
  type: "number" as const,
  format: "currency",
}));
const MONTH = "sales_calendar.month.month";

/** Twelve months of big numbers, which make the month table wider than the chat. */
const monthRows = Array.from({ length: 12 }, (_, index) => ({
  [MONTH]: `2026-${String(index + 1).padStart(2, "0")}-01T00:00:00.000`,
  ...Object.fromEntries(
    COLUMNS.map((column, at) => [column.name, (index + 3) * (at + 7) * 91_337.17]),
  ),
}));

const WIDE_CUBE: CubePreviewResult = {
  name: "sales_calendar",
  title: "Sales calendar",
  description: "One row per market and campaign day, with the plan beside what happened.",
  mart: "fct_sales_calendar",
  file: "model/cubes/sales_calendar.yml",
  table: "lake.marts.fct_sales_calendar",
  definition: "cubes:\n  - name: sales_calendar\n    sql_table: lake.marts.fct_sales_calendar\n",
  members: [
    ...SPLITS.map((title) => ({
      name: `sales_calendar.${slug(title)}`,
      title,
      kind: "dimension" as const,
      visibleTo: ["everyone"],
    })),
    ...NAMES.map((title) => ({
      name: metric(title),
      title,
      kind: "metric" as const,
      visibleTo: ["everyone"],
    })),
  ],
  key: { column: "sales_calendar_id", tested: true },
  warnings: [],
  days: { from: "2026-10-19", to: "2026-11-17" },
  months: { from: "2026-01-01", to: "2026-12-31" },
  total: { columns: COLUMNS, rows: monthRows.slice(0, 1), truncated: false },
  byMonth: {
    columns: [{ name: MONTH, title: "Month", type: "time" as const }, ...COLUMNS],
    rows: monthRows,
    truncated: false,
  },
  version: 1,
};

const ROUND: HistoryItem[] = [
  { type: "person", text: "How did the sales calendar track against plan this year?" },
  { type: "tool", callId: "a", tool: "query.run" },
  { type: "tool_result", callId: "a", ok: true },
  {
    type: "agent",
    text:
      "Revenue ran ahead of plan in eight of twelve months, and paid media spend stayed within 5% " +
      "of plan in every month but March. The biggest gap was in the spring campaigns, where the " +
      "forecast assumed a longer offer than the one that ran.",
  },
];

/** Three rounds of questions, then a draft cube whose month table needs more than the column. */
export const WIDE_CHAT: ConversationDetail = {
  id: "c1",
  title: "Sales calendar against plan",
  createdAt: "2026-11-06T19:00:00.000Z",
  updatedAt: "2026-11-06T19:05:00.000Z",
  unread: false,
  history: [
    ...ROUND,
    ...ROUND,
    ...ROUND,
    { type: "person", text: "Make a cube for the sales calendar." },
    { type: "tool", callId: "c", tool: "draft.preview" },
    { type: "tool_result", callId: "c", ok: true, cubePreview: WIDE_CUBE },
    { type: "agent", text: "Here is the draft cube. Open Each month to see every month." },
  ],
  questions: [],
};
