// The chat panel's states, floating over a page: a new chat, an answer streaming in, a command
// running, a message waiting for the agent to read it, the agent's questions, a failure, and a width
// the browser remembered. Made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { FeedbackProvider } from "./feedback-tools.ts";
import { ChatPanel } from "./panel.tsx";
import { startersFor } from "./starters.ts";
import { EMPTY_VIEW } from "./state.ts";
import type { ChatView } from "./view.ts";
import type { ChatController } from "./chat-controller.ts";
import { SIDEBAR_KEY, WIDTH_KEY } from "./width-math.ts";
import type { ApprovalMode, HistoryItem } from "@dipper/agent/browser";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { NEW_CUSTOMERS } from "../../../stories/sample-answer.ts";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";

/** A chat that shows `view` and does nothing when used. */
function sampleChat(view: Partial<ChatView>): ChatController {
  return sampleChatController({
    conversations: [
      {
        id: "c1",
        title: "How did last week compare?",
        createdAt: "2026-11-06T18:00:00.000Z",
        updatedAt: "2026-11-06T18:04:00.000Z",
        unread: false,
      },
    ],
    current: "c1",
    view: { ...EMPTY_VIEW, ...view },
    retry: () => undefined,
  });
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
        roll,
      }),
  },
};

export const Answered: Story = { args: { chat: sampleChat({ history: EARLIER }) } };

/** An admin turned chat off while the panel was open: it stays to read, and sends nothing. */
export const TurnedOff: Story = {
  args: { chat: sampleChat({ history: EARLIER }), off: "off" },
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

function ApprovalChat({
  start,
  ...args
}: Parameters<typeof ChatPanel>[0] & { start: ApprovalMode }) {
  const [mode, select] = useState(start);
  const approval = { mode, modes: APPROVAL_MODES, disabled: false, select };
  return <ChatPanel {...args} chat={{ ...args.chat, approval }} />;
}

const APPROVAL_MODES: readonly ApprovalMode[] = ["manual", "auto"];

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

const SIDEBAR_NOW = new Date("2026-11-06T18:10:00.000Z");

const SIDEBAR_CONVERSATIONS: ChatController["conversations"] = [
  {
    id: "c1",
    title: "How did last week compare?",
    createdAt: "2026-11-06T18:00:00.000Z",
    updatedAt: "2026-11-06T18:08:00.000Z",
    unread: false,
  },
  {
    id: "c2",
    title: "Which products are driving returns?",
    createdAt: "2026-11-06T17:00:00.000Z",
    updatedAt: "2026-11-06T17:50:00.000Z",
    unread: true,
  },
  {
    id: "c3",
    title: "Load Shopify orders for Q4",
    createdAt: "2026-11-06T17:20:00.000Z",
    updatedAt: "2026-11-06T17:28:00.000Z",
    unread: false,
    waiting: true,
  },
  {
    id: "c4",
    title: "Discount code usage in November",
    createdAt: "2026-11-05T14:00:00.000Z",
    updatedAt: "2026-11-05T14:00:00.000Z",
    unread: false,
  },
  {
    id: "c5",
    title: "Why did AOV drop on Tuesday?",
    createdAt: "2026-11-02T14:00:00.000Z",
    updatedAt: "2026-11-02T14:00:00.000Z",
    unread: false,
  },
];

/** At 680px or wider, the floating popup shows the conversation sidebar instead of Recent. */
export const WideWithSidebar: Story = {
  args: {
    chat: { ...sampleChat({ history: EARLIER }), conversations: SIDEBAR_CONVERSATIONS },
    copyId: true,
    now: SIDEBAR_NOW,
  },
  beforeEach: () => {
    window.localStorage.setItem(WIDTH_KEY, "840");
    window.localStorage.removeItem(SIDEBAR_KEY);
    return () => {
      window.localStorage.removeItem(WIDTH_KEY);
      window.localStorage.removeItem(SIDEBAR_KEY);
    };
  },
};

/** Expanded to a full page, the conversation sidebar sits beside the centered thread. */
export const ExpandedWithSidebar: Story = {
  args: {
    chat: { ...sampleChat({ history: EARLIER }), conversations: SIDEBAR_CONVERSATIONS },
    copyId: true,
    now: SIDEBAR_NOW,
  },
  beforeEach: () => {
    window.localStorage.removeItem(SIDEBAR_KEY);
    return () => {
      window.localStorage.removeItem(SIDEBAR_KEY);
    };
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Expand chat" }));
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

/** A long change to allow, as Dipper asks about it, with its AI summary where one is given. */
const publishing = (summary?: string | null) =>
  sampleChat({
    history: [{ type: "person", text: "Publish the repeat customer metric." }],
    questions: [
      {
        id: "write-call-3",
        kind: "write",
        questions: [
          {
            header: "Permission",
            question: "Publish the metric orders.repeat_customers?",
            effect:
              'Adds the metric "Repeat customers" to orders, for everyone to query. People who bought at least twice, less those whose orders were all cancelled. Takes effect straight away.',
            details: [
              "Calculated as a count of different values of {CUBE}.customer_id, where {CUBE}.customer_order_number > 1 AND NOT {CUBE}.is_cancelled.",
              "",
              "draft.publish",
              "  kind: metric",
              "  name: orders.repeat_customers",
              "  version: 3",
            ].join("\n"),
            ...(summary === undefined ? {} : { summary }),
            options: [
              { label: "Allow", description: "" },
              { label: "Don't allow", description: "" },
            ],
          },
        ],
      },
    ],
  });

/** A fast AI model sums up a long change above Dipper's own words. */
export const AskingWithASummary: Story = {
  args: {
    chat: publishing(
      "Everyone will be able to see how many customers have bought more than once. Cancelled orders don’t count.",
    ),
  },
};

/** Two changes asked about at once, as ask_together puts them. */
const rescheduling = (summary?: string | null) =>
  sampleChat({
    history: [{ type: "person", text: "Refresh Squarespace at 11 every night, and turn it on." }],
    questions: [
      {
        id: "write-call-9",
        kind: "write",
        questions: [
          {
            header: "Permission",
            question: "Make these 2 changes?",
            effect: [
              "- Change when Squarespace · Keep up to date runs",
              "Before: Daily at 6:11 AM",
              "After: Daily at 11:00 PM",
              "This schedule is off, and changing its times doesn’t turn it on. Anything queued or running now still finishes.",
              "- Turn on the schedule Squarespace · Keep up to date",
              "It loads new data from its next scheduled time. Pauses and exceptions still apply.",
              "",
              "Each takes effect straight away, one by one.",
            ].join("\n"),
            details: [
              "Dipper saves these schedules together in one commit and checks them in Dagster.",
              "",
              "load.schedule.apply",
              "  changes:",
              "    - load: squarespace_load",
              "      schedule: squarespace_refresh_schedule",
              "      cadence: 0 23 * * *",
              "  version: 5b1c9a",
              "",
              "load.schedule",
              "  load: squarespace_load",
              "  schedule: squarespace_refresh_schedule",
              "  on: true",
            ].join("\n"),
            ...(summary === undefined ? {} : { summary }),
            options: [
              { label: "Allow", description: "" },
              { label: "Don't allow", description: "" },
            ],
          },
        ],
      },
    ],
  });

export const AskingAboutSeveralChanges: Story = {
  args: {
    chat: rescheduling(
      "Squarespace will refresh every day at 11 PM instead of 6:11 AM, and its schedule will be turned on.",
    ),
  },
};

/** Dipper's own words, each change a point of a list. */
export const AskingAboutSeveralChangesWithoutASummary: Story = { args: { chat: rescheduling() } };

/** The buttons work while the summary is written. */
export const AskingWhileTheSummaryIsWritten: Story = { args: { chat: publishing(null) } };

/** Dipper's own words are enough when there is no summary, as with AI chat over its limit. */
export const AskingWithoutASummary: Story = { args: { chat: publishing() } };

/** A short change needs no summary. */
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
              question: "Rename Weekly sales to Weekly revenue?",
              effect: "Takes effect straight away.",
              details: "app.set\n  app: weekly-sales\n  title: Weekly revenue",
              options: [
                { label: "Allow", description: "" },
                { label: "Don't allow", description: "" },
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
              effect:
                "As sam@acme.com, with your own sign-in. At mcp.gorgias.com. This tool can make changes. Sends the 3 values shown. Takes effect there straight away.",
              options: [
                { label: "Allow", description: "" },
                { label: "Don't allow", description: "" },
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
              effect: `The time is in the schedule's time zone. ${LONG_SCHEDULE} stays on or off as it was. Takes effect straight away.`,
              details: `Dipper commits the change to client.yaml as you, then Dagster loads ${LONG_SCHEDULE} again.`,
              options: [
                { label: "Allow", description: "" },
                { label: "Don't allow", description: "" },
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
    },
  },
};
