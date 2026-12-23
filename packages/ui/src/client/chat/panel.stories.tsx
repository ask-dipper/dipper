// The chat panel's states, floating over a page: a new chat, an answer streaming in, a command
// running, a message waiting for the agent to read it, the agent's questions, a failure, and a width
// the browser remembered. Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { FeedbackProvider } from "./feedback-tools.ts";
import { ChatPanel } from "./panel.tsx";
import { startersFor } from "./starters.ts";
import { EMPTY_VIEW, type ChatView } from "./state.ts";
import type { ChatController } from "./use-chat.ts";
import { WIDTH_KEY } from "./width-math.ts";
import type { ApprovalMode, HistoryItem, ShownAnswer, Speed } from "@dipper/agent/browser";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";

/** A chat that shows `view` and does nothing when used. */
function sampleChat(view: Partial<ChatView>): ChatController {
  const none = (): void => undefined;
  return {
    conversations: [
      {
        id: "c1",
        title: "How did last week compare?",
        createdAt: "2026-11-06T18:00:00.000Z",
        updatedAt: "2026-11-06T18:04:00.000Z",
        unread: false,
      },
    ],
    listed: true,
    listFailure: undefined,
    current: "c1",
    view: { ...EMPTY_VIEW, ...view },
    send: none,
    answer: async () => Promise.resolve(),
    stop: none,
    withdraw: none,
    retry: none,
    select: none,
    startNew: none,
    remove: async () => Promise.resolve(),
    refresh: none,
    readAgain: none,
  };
}

const EARLIER: HistoryItem[] = [
  { type: "person", text: "How did last week compare?" },
  { type: "tool", callId: "a", tool: "discover" },
  { type: "tool_result", callId: "a", ok: true },
  { type: "tool", callId: "b", tool: "query.run" },
  { type: "tool_result", callId: "b", ok: true },
  {
    type: "agent",
    text: "Net revenue was **$41,200** last week, up 12% on the week before.",
  },
];

const RETURNS_QUESTION = {
  message: { text: "Which products are driving returns?" },
  requestId: "r1",
};

const RETURNS =
  "Two products account for most returns this period:\n\n" +
  "- **Packable Rain Shell**: 9.4% return rate, mostly *wrong size*\n" +
  "- **Cozy Hoodie**: 7.2%, up from 5.1% last per";

const meta = {
  title: "Chat/Panel",
  component: ChatPanel,
  parameters: { layout: "fullscreen" },
  args: { api: fakeChatApi(), chat: sampleChat({}), onClose: () => undefined },
  decorators: [
    (Story) => (
      <div className="flex h-screen justify-end bg-background pt-14 [--chrome:3.5rem]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ChatPanel>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: {
    chat: { ...sampleChat({}), current: undefined },
    starters: (roll) =>
      startersFor({
        open: {
          title: "Weekly sales",
          components: ["Revenue by week"],
          dates: { value: { operator: "in_last", count: 8, unit: "week" } },
        },
        apps: [],
        metrics: [],
        skills: [],
        editor: true,
        dark: false,
        roll,
      }),
  },
};

export const Answered: Story = { args: { chat: sampleChat({ history: EARLIER }) } };

const CUSTOMERS = "customers.new_count";

const NEW_CUSTOMERS: ShownAnswer = {
  line: "New customers, last week",
  app: {
    id: "answer",
    title: "New customers, last week",
    datasets: { answer: { limit: 500, measures: [CUSTOMERS] } },
    layout: {
      fill: {
        type: "kpi",
        id: "answer",
        dataset: "answer",
        field: CUSTOMERS,
        title: "New customers",
      },
    },
  },
  result: {
    columns: [{ name: CUSTOMERS, title: "New customers", type: "number", aggType: "sum" }],
    current: { dates: null, rows: [{ [CUSTOMERS]: 21_824 }], truncated: false },
    comparison: null,
    note: null,
  },
  asOf: null,
};

/** What to do next with an answer, under a reply that showed a number (concept/chat.md#next-steps). */
export const NextSteps: Story = {
  args: {
    chat: sampleChat({
      history: [
        { type: "person", text: "How many new customers last week?" },
        { type: "tool", callId: "a", tool: "query.run" },
        { type: "tool_result", callId: "a", ok: true, answer: NEW_CUSTOMERS },
        { type: "agent", text: "There were **21,824** new customers last week." },
      ],
    }),
  },
};

/** Copy and thumbs on the latest reply and in the same place on older replies. */
export const ReplyActions: Story = {
  args: {
    chat: sampleChat({
      history: [
        ...EARLIER,
        { type: "person", text: "How many items were returned?" },
        { type: "agent", text: "There were 82 returns last week." },
      ],
    }),
  },
  render: (args) => (
    <FeedbackProvider value={{ ratings: new Map(), rate: async () => Promise.resolve() }}>
      <ChatPanel {...args} />
    </FeedbackProvider>
  ),
};

/** A long dbt path in inline code, as it appears in a build failure. */
export const LongTableName: Story = {
  args: {
    chat: sampleChat({
      history: [
        { type: "person", text: "Did the draft build?" },
        {
          type: "agent",
          text: "The draft failed to build in `models/intermediate/int_shopify_order_line_allocations_with_refunds_and_discounts.sql`. The published models are unchanged.",
        },
      ],
    }),
  },
};

const SPEEDS: readonly Speed[] = ["standard", "fast", "ultrafast"];

function SpeedChat({ start, ...args }: Parameters<typeof ChatPanel>[0] & { start: Speed }) {
  const [speed, setSpeed] = useState(start);
  const cycle = (): void => {
    setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? "standard");
  };
  const chat = { ...args.chat, speed: { speed, speeds: SPEEDS, disabled: false, cycle } };
  return <ChatPanel {...args} chat={chat} />;
}

/** The bolt on a model with a speed choice. A click moves to the next speed. */
export const SpeedStandard: Story = {
  ...Answered,
  render: (args) => <SpeedChat {...args} start="standard" />,
};

export const SpeedFast: Story = {
  ...Answered,
  render: (args) => <SpeedChat {...args} start="fast" />,
};

export const SpeedUltrafast: Story = {
  ...Answered,
  render: (args) => <SpeedChat {...args} start="ultrafast" />,
};

function ApprovalChat({
  start,
  ...args
}: Parameters<typeof ChatPanel>[0] & { start: ApprovalMode }) {
  const [mode, select] = useState(start);
  const approval = { mode, modes: APPROVAL_MODES, disabled: false, select };
  return <ChatPanel {...args} chat={{ ...args.chat, approval }} />;
}

const APPROVAL_MODES: readonly ApprovalMode[] = ["manual", "auto", "all"];

/** Opens the approval menu, whose button names the mode in force. */
const openApprovals: NonNullable<Story["play"]> = async ({ canvasElement }) => {
  await userEvent.click(
    within(canvasElement).getByRole("button", { name: /^Approvals for this conversation/ }),
  );
};

/** The approval menu open in Auto, the mode a workspace with a judge starts in. */
export const ApprovalAuto: Story = {
  ...Answered,
  render: (args) => <ApprovalChat {...args} start="auto" />,
  play: openApprovals,
};

/** The menu before the first message: the mode picked here starts the conversation. */
export const ApprovalBeforeFirstMessage: Story = {
  ...Empty,
  render: (args) => <ApprovalChat {...args} start="auto" />,
  play: openApprovals,
};

/** Manual, which asks before every change. */
export const ApprovalManual: Story = {
  ...Answered,
  render: (args) => <ApprovalChat {...args} start="manual" />,
  play: openApprovals,
};

/** Approve all shows in the header in orange, so the person sees it is on. */
export const ApprovalAll: Story = {
  ...Answered,
  render: (args) => <ApprovalChat {...args} start="all" />,
};

/**
 * The Recent menu as a developer, an admin, or the support account sees it, with Copy conversation
 * ID above Remove from history.
 */
export const CopyConversationId: Story = {
  args: { chat: sampleChat({ history: EARLIER }), copyId: true },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Recent" }));
  },
};

const MANY_RECENT_TITLES = [
  "How did last week compare?",
  "Which products are driving returns?",
  "Net revenue by channel this quarter",
  "Why did AOV drop on Tuesday?",
  "Wholesale orders by region",
  "Top 10 SKUs by gross margin",
  "Repeat purchase rate for Q3 cohort",
  "Discount code usage in November",
  "Packable Rain Shell stockout impact",
  "Cozy Hoodie return reasons by size",
  "Daily orders vs 30-day rolling average",
  "New vs returning customer revenue",
  "Amazon marketplace fees breakdown",
  "Shipping cost as a share of gross sales",
  "Subscription churn after month two",
  "Email campaign attribution last week",
  "Holiday promo lift compared to last year",
  "Refund lag from order date",
  "Bundle attachment rate on outerwear",
  "Storefront conversion by device type",
  "Gift card redemptions this month",
  "Wholesale accounts overdue on reorders",
  "Inventory days on hand by category",
  "Weekly contribution margin trend",
];

/**
 * The Recent menu with many conversations: the list scrolls inside a bounded menu height while
 * the header label and bottom actions stay pinned.
 */
export const ManyRecentConversations: Story = {
  args: {
    chat: {
      ...sampleChat({ history: EARLIER }),
      conversations: MANY_RECENT_TITLES.map(
        (title, index): ChatController["conversations"][number] => ({
          id: `c${String(index + 1)}`,
          title,
          createdAt: "2026-11-06T18:00:00.000Z",
          updatedAt: "2026-11-06T18:04:00.000Z",
          unread: index === 1,
          ...(index === 2 ? { waiting: true } : {}),
        }),
      ),
    },
    copyId: true,
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Recent, unread reply" }),
    );
  },
};

/** The panel as wide as the person last dragged it in this browser (concept/chat.md). */
export const AtAStoredWidth: Story = {
  args: { chat: sampleChat({ history: EARLIER }) },
  beforeEach: () => {
    window.localStorage.setItem(WIDTH_KEY, "600");
    return () => {
      window.localStorage.removeItem(WIDTH_KEY);
    };
  },
};

export const Streaming: Story = {
  args: {
    chat: sampleChat({
      history: EARLIER,
      sent: RETURNS_QUESTION,
      running: true,
      live: [
        { kind: "tool", callId: "c", tool: "query.run", state: "ok" },
        { kind: "text", text: RETURNS },
      ],
    }),
  },
};

export const ToolRunning: Story = {
  args: {
    chat: sampleChat({
      history: EARLIER,
      sent: RETURNS_QUESTION,
      running: true,
      live: [
        { kind: "tool", callId: "c", tool: "discover", state: "ok" },
        { kind: "tool", callId: "d", tool: "query.run", state: "running" },
      ],
    }),
  },
};

/**
 * A message the person wrote while the agent works, faded at the bottom until the agent reads it
 * after its current step (concept/chat.md#a-run-in-progress).
 */
export const WaitingWhileItWorks: Story = {
  args: {
    chat: sampleChat({
      history: EARLIER,
      sent: RETURNS_QUESTION,
      running: true,
      live: [
        { kind: "tool", callId: "c", tool: "discover", state: "ok" },
        { kind: "tool", callId: "d", tool: "query.run", state: "running" },
      ],
      waiting: [{ message: { text: "Just for this month, please." }, requestId: "r2" }],
    }),
  },
};

/** The agent started a load and ended its turn; Dipper waits on the run and says how it stands. */
export const WaitingOnARun: Story = {
  args: {
    api: fakeChatApi({
      getRun: async (id) =>
        Promise.resolve({
          id,
          job: "shopify_orders",
          status: "running",
          queuedAt: "2026-11-06T18:00:00.000Z",
          startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
          usualSeconds: 720,
        }),
    }),
    chat: sampleChat({
      history: [
        { type: "person", text: "Load the shop's orders, then tell me how it went." },
        { type: "agent", text: "Started the load. I'll pick up when it ends." },
      ],
      following: [{ kind: "run", id: "run-1" }],
    }),
  },
};

export const Questions: Story = {
  args: {
    chat: sampleChat({
      history: [{ type: "person", text: "How is revenue trending by channel?" }],
      questions: [
        {
          id: "q1",
          kind: "ask",
          questions: [
            {
              header: "Revenue",
              question: "Which revenue do you mean?",
              options: [
                {
                  label: "Net revenue (Recommended)",
                  description: "After discounts and refunds",
                  metric: "sales.net_revenue",
                },
                { label: "Gross sales", description: "Before discounts and refunds" },
              ],
            },
            {
              header: "Channels",
              question: "Which channels should I include?",
              multiSelect: true,
              options: [
                { label: "Online store", description: "Shopify web orders" },
                { label: "Wholesale", description: "B2B orders" },
                { label: "Amazon", description: "Marketplace orders" },
              ],
            },
          ],
        },
      ],
    }),
  },
};

/** Dipper asks before a write that takes effect straight away, with the same form. */
export const AskingBeforeAWrite: Story = {
  args: {
    chat: sampleChat({
      history: [{ type: "person", text: "Rename weekly sales to Weekly revenue." }],
      questions: [
        {
          id: "write-call-1",
          kind: "write",
          questions: [
            {
              header: "Permission",
              question: "Rename the app weekly-sales?",
              options: [
                {
                  label: "Allow",
                  description:
                    'Run app.set with {"app":"weekly-sales","title":"Weekly revenue"} once.',
                },
                { label: "Don't allow", description: "Don't run it." },
              ],
            },
          ],
        },
      ],
    }),
  },
};

/** Dipper asks before a tool of an outside MCP server, and shows all that would be sent. */
export const AskingBeforeAnMcpTool: Story = {
  args: {
    chat: sampleChat({
      history: [{ type: "person", text: "Reply to ticket 4821 that the refund is on its way." }],
      questions: [
        {
          id: "write-call-2",
          kind: "write",
          questions: [
            {
              header: "Permission",
              question: "Run send_reply in Gorgias?",
              sends: `"ticket_id": 4821\n"text": "Hi Priya,\\n\\n${"Your refund is on its way, and it reaches your card within five working days. ".repeat(12)}"\n"close_ticket": true`,
              options: [
                {
                  label: "Allow",
                  description:
                    "As sam@acme.com, with your own sign-in. At mcp.gorgias.com. This tool can make changes. Sends the 3 values above. Takes effect there straight away.",
                },
                { label: "Don't allow", description: "Don't run it." },
              ],
            },
          ],
        },
      ],
    }),
  },
};

export const Failed: Story = {
  args: {
    chat: sampleChat({
      history: EARLIER,
      sent: RETURNS_QUESTION,
      problem: "The AI model didn't answer. Try again in a minute.",
    }),
  },
};

const LONG_SCHEDULE = "google_sheets_company_inputs_marketing_forecast_refresh";
const LONG_URL =
  "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit?usp=sharing&gid=1234567890";

/** Long pasted URLs, plain links, tables, and long identifiers inside permission cards wrap inside the panel. */
export const LongText: Story = {
  args: {
    chat: sampleChat({
      history: [
        { type: "person", text: `Please check ${LONG_URL}` },
        {
          type: "agent",
          text: [
            `Reading ${LONG_URL} and updating \`${LONG_SCHEDULE}\`.`,
            "",
            "| Field | Description |",
            "| --- | --- |",
            "| `marketing_spend_forecast_usd` | Forecasted daily spend |",
          ].join("\n"),
        },
      ],
      questions: [
        {
          id: "q-long-text",
          kind: "write",
          questions: [
            {
              header: "Permission",
              question: `Start ${LONG_SCHEDULE} at 23:55, on the schedule ${LONG_SCHEDULE}?`,
              options: [
                {
                  label: "Allow",
                  description: `The time is in the schedule's time zone. Dipper commits the change to client.yaml as you, then Dagster loads ${LONG_SCHEDULE} again. Whether the schedule stays as it was. Takes effect straight away.`,
                },
                { label: "Don't allow", description: "Don't run it." },
              ],
            },
          ],
        },
      ],
    }),
  },
};

/** The transcript scrolls above the composer and the selection stays with the question. */
export const WorkbookSelection: Story = {
  args: {
    workbook: {
      selection: { sheetId: "metrics", name: "Daily Order Metrics", range: "E8", revision: 7 },
      refresh: () => undefined,
    },
    chat: {
      ...sampleChat({
        history: [
          ...EARLIER,
          {
            type: "person",
            text: "Add a tab with daily revenue, orders, customers and units by channel.",
          },
          {
            type: "agent",
            text: "I added **Daily Order Metrics**. It covers the last 30 complete days with one row per order date and channel.\n\nThe new tab is read-only. You can use it in formulas on the other sheets.",
          },
          { type: "person", text: "How many customers ordered on the first day?" },
          {
            type: "agent",
            text: "On the first day, **4,525** customers ordered online and **35** at a store.\n\nA customer can order in both places. Count distinct customers across the two channels to get the daily total.",
          },
        ],
      }),
      thinking: {
        level: "high",
        levels: ["medium", "high"],
        disabled: false,
        select: () => undefined,
      },
    },
  },
};
