// Production Storybook stories for Routines in chat (concept/routines.md): recurring routine
// header strip, Permissions popover, collapsed quiet runs, history pagination, Paused approval
// state, Recent dropdown marks, and Pending one-off follow-up bar. Made-up Acme data.
import type { ConversationSummary, HistoryItem, OpenQuestions } from "@dipper/agent/browser";
import type { RoutineGrant, RoutineView } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { userEvent, within } from "storybook/test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import { KEEPER, signInServer } from "../../../test/client/chat/sample-keeper.ts";
import { AnswerToolsProvider, PLAIN_LOOK } from "./answer-tools.ts";
import { FeedbackProvider } from "./feedback-tools.ts";
import { ChatPanel } from "./panel.tsx";
import { EMPTY_VIEW } from "./state.ts";
import type { ChatView } from "./view.ts";
import type { RoutineController } from "./chat-controller.ts";

const NOW = new Date("2026-12-06T15:00:00.000Z");
const API = fakeChatApi({
  whoami: async () => Promise.resolve(KEEPER),
  listMcpServers: async () =>
    Promise.resolve({
      servers: [signInServer("slack", "Slack"), signInServer("notion", "Notion")],
      known: [],
    }),
});
const NOOP = (): void => undefined;

const SAMPLE_GRANTS: readonly RoutineGrant[] = [
  {
    id: "g-1",
    command: "web.read",
    target: "docs.example.com/releases",
    label: "Read docs.example.com/releases",
    grantedAt: "2026-11-24T14:00:00.000Z",
  },
  {
    id: "g-2",
    command: "app.publish",
    target: "weekly-sales",
    label: "Publish app weekly-sales",
    grantedAt: "2026-11-28T14:00:00.000Z",
  },
  {
    id: "g-3",
    command: "home.mirror.refresh",
    target: "workspace",
    label: "Refresh Home numbers",
    grantedAt: "2026-12-01T14:00:00.000Z",
  },
];

const CONVERSATIONS: readonly ConversationSummary[] = [
  {
    id: "conv-sales",
    title: "Monday sales briefing",
    createdAt: "2026-11-10T14:00:00.000Z",
    updatedAt: "2026-12-07T14:00:00.000Z",
    unread: true,
  },
  {
    id: "conv-releases",
    title: "New Dipper release watch",
    createdAt: "2026-11-15T14:00:00.000Z",
    updatedAt: "2026-12-06T14:00:00.000Z",
    unread: false,
  },
  {
    id: "conv-margin",
    title: "Margin anomaly check",
    createdAt: "2026-11-20T14:00:00.000Z",
    updatedAt: "2026-12-05T14:00:00.000Z",
    unread: false,
  },
  {
    id: "conv-audit",
    title: "Weekly data refresh audit",
    createdAt: "2026-12-06T13:00:00.000Z",
    updatedAt: "2026-12-06T14:15:00.000Z",
    unread: false,
    waiting: true,
  },
  {
    id: "conv-returns",
    title: "Why did returns spike last Tuesday?",
    createdAt: "2026-12-05T18:00:00.000Z",
    updatedAt: "2026-12-05T18:30:00.000Z",
    unread: false,
  },
];

function makeRoutine(overrides: Partial<RoutineView>): RoutineView {
  return {
    id: "r-releases",
    owner: "sam@acme.com",
    name: "New Dipper release watch",
    kind: "recurring",
    schedule: "0 9 * * 1-5",
    runAt: null,
    delivery: "quiet_when_unchanged",
    state: "active",
    pausedReason: null,
    createdAt: "2026-11-15T14:00:00.000Z",
    updatedAt: "2026-12-05T14:00:00.000Z",
    lastRun: { at: "2026-12-05T14:00:00.000Z", outcome: "quiet" },
    spendUsd: 0.42,
    scheduleInWords: "Weekdays at 9:00 AM",
    nextRunAt: "2026-12-07T14:00:00.000Z",
    prompt: "Check docs.example.com/releases and compare order volume.",
    skill: null,
    skillInputs: {},
    conversation: "conv-releases",
    grants: [...SAMPLE_GRANTS],
    ...overrides,
  };
}

function olderQuietRuns(count: number): HistoryItem[] {
  return Array.from({ length: count }, (_, idx): HistoryItem[] => {
    const day = 16 + idx;
    const label = `Nov ${String(day)} · 9:00 AM · Nothing new`;
    const at = `2026-11-${String(day)}T14:00:00.000Z`;
    return [
      { type: "dipper", text: label, at, quiet: true },
      { type: "tool", callId: `old-q-${String(idx)}`, tool: "web.read" },
      { type: "tool_result", callId: `old-q-${String(idx)}`, ok: true },
      { type: "agent", text: "Checked release notes and revenue; nothing noteworthy." },
    ];
  }).flat();
}

const RECURRING_HISTORY: readonly HistoryItem[] = [
  ...olderQuietRuns(8),
  {
    type: "dipper",
    text: "Dec 4 · 9:00 AM · Nothing new",
    at: "2026-12-04T14:00:00.000Z",
    quiet: true,
  },
  { type: "tool", callId: "q-dec4", tool: "web.read" },
  { type: "tool_result", callId: "q-dec4", ok: true },
  {
    type: "agent",
    text: "Read release notes on docs.example.com/releases and verified net revenue stayed normal.",
  },
  {
    type: "dipper",
    text: "Dec 5 · 9:00 AM · Nothing new",
    at: "2026-12-05T14:00:00.000Z",
    quiet: true,
  },
  { type: "tool", callId: "q-dec5", tool: "query.run" },
  { type: "tool_result", callId: "q-dec5", ok: true },
  { type: "agent", text: "No new release entries and refund rate held steady at 3.2%." },
  { type: "dipper", text: "Sunday, Dec 6 · 9:00 AM", at: "2026-12-06T14:00:00.000Z" },
  { type: "tool", callId: "r-dec6-a", tool: "web.read" },
  { type: "tool_result", callId: "r-dec6-a", ok: true },
  { type: "tool", callId: "r-dec6-b", tool: "query.run" },
  { type: "tool_result", callId: "r-dec6-b", ok: true },
  {
    type: "agent",
    text: "Net revenue reached **$48,620** over the weekend, up **14.2%** vs. the prior week, led by the winter jacket restock.",
  },
  { type: "person", text: "Did average order value hold up during the restock?" },
  { type: "agent", text: "Yes — AOV finished at **$118**, up **$4** from the week before." },
];

const APPROVAL_QUESTION: OpenQuestions = {
  id: "q-routine-grant",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Publish Weekly sales?",
      effect:
        "Everyone who can open Weekly sales sees the new version. Takes effect straight away.",
      details: "app.publish\n  app: weekly-sales\n  version: 4",
      options: [
        { label: "Allow once", description: "" },
        {
          label: "Allow always for this routine",
          description:
            "Publish app weekly-sales on future runs of Monday sales briefing without asking.",
        },
        { label: "Don't allow", description: "" },
      ],
    },
  ],
};

interface StoryHarnessProps {
  readonly current: string;
  readonly view: Partial<ChatView>;
  readonly initialRoutines: readonly RoutineView[];
}

type Update = (id: string, fn: (each: RoutineView) => RoutineView) => void;

/** Hands the story's routine over, back, and lends it a sign-in. */
const owning = (update: Update): Pick<RoutineController, "transfer" | "take" | "lend"> => ({
  transfer: async ({ id, role, groups = [], scopes = [], lend = [] }) => {
    const lent = lend.map((server) => ({ server, by: "sam@acme.com" }));
    const workspace = { role, groups, scopes, by: "sam@acme.com", lent };
    update(id, (each) => ({ ...each, workspace }));
    return Promise.resolve();
  },
  take: async (id) => {
    update(id, ({ workspace: _workspace, ...each }) => each);
    return Promise.resolve();
  },
  lend: async (id, server, lend) => {
    update(id, ({ workspace, ...each }) => {
      const others = (workspace?.lent ?? []).filter((one) => one.server !== server);
      const lent = lend ? [...others, { server, by: "sam@acme.com" }] : others;
      return {
        ...each,
        ...(workspace === undefined ? {} : { workspace: { ...workspace, lent } }),
      };
    });
    return Promise.resolve();
  },
});

function deriveController(
  routines: readonly RoutineView[],
  currentId: string,
  setRoutines: React.Dispatch<React.SetStateAction<readonly RoutineView[]>>,
): RoutineController {
  const byConversation = new Map<string, RoutineView>();
  for (const routine of routines) {
    if (routine.kind === "recurring" && typeof routine.conversation === "string") {
      byConversation.set(routine.conversation, routine);
    }
  }
  const update: Update = (id, fn) => {
    setRoutines((prev) => prev.map((each) => (each.id === id ? fn(each) : each)));
  };
  return {
    byConversation,
    current: byConversation.get(currentId),
    pendingFollowUps: routines.filter(
      (r) => r.kind === "one_off" && r.state === "active" && r.conversation === currentId,
    ),
    busy: undefined,
    error: undefined,
    pause: (id) => {
      update(id, (each) => ({ ...each, state: "paused", nextRunAt: null }));
    },
    resume: (id) => {
      update(id, (each) => ({
        ...each,
        state: "active",
        pausedReason: null,
        nextRunAt: "2026-12-07T14:00:00.000Z",
      }));
    },
    runNow: NOOP,
    remove: (id) => {
      setRoutines((prev) => prev.filter((each) => each.id !== id));
    },
    ...owning(update),
    revokeGrant: (id, grantId) => {
      update(id, (each) => ({
        ...each,
        grants: (each.grants ?? []).filter((grant) => grant.id !== grantId),
      }));
    },
  };
}

function RoutineChatHarness({ current, view, initialRoutines }: StoryHarnessProps): ReactNode {
  const [routines, setRoutines] = useState<readonly RoutineView[]>(initialRoutines);
  const controller = deriveController(routines, current, setRoutines);
  const chat = sampleChatController({
    conversations: CONVERSATIONS,
    current,
    view: { ...EMPTY_VIEW, conversation: current, ...view },
    routines: controller,
  });
  return <ChatPanel api={API} chat={chat} now={NOW} onClose={NOOP} />;
}

const DEFAULT_ROUTINES: readonly RoutineView[] = [
  makeRoutine({
    id: "r-sales",
    name: "Monday sales briefing",
    schedule: "0 9 * * 1",
    scheduleInWords: "Mondays at 9:00 AM",
    delivery: "always",
    conversation: "conv-sales",
    grants: [],
  }),
  makeRoutine({}),
  makeRoutine({
    id: "r-margin",
    name: "Margin anomaly check",
    schedule: "0 8 * * *",
    scheduleInWords: "Daily at 8:00 AM",
    state: "paused",
    pausedReason: "Failed 2 times in a row: Cube query timed out.",
    nextRunAt: null,
    conversation: "conv-margin",
    grants: SAMPLE_GRANTS.slice(0, 1),
  }),
];

const meta = {
  title: "Chat/Routines",
  component: RoutineChatHarness,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <FeedbackProvider value={{ ratings: new Map(), rate: async () => Promise.resolve() }}>
        <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK } }}>
          <div className="flex h-screen justify-end bg-background pt-14">
            <Story />
          </div>
        </AnswerToolsProvider>
      </FeedbackProvider>
    ),
  ],
} satisfies Meta<typeof RoutineChatHarness>;
export default meta;

type Story = StoryObj<typeof meta>;

export const RecurringRoutine: Story = {
  args: {
    current: "conv-releases",
    initialRoutines: DEFAULT_ROUTINES,
    view: { history: [...RECURRING_HISTORY] },
  },
};

export const ExpandedPermissionsOpen: Story = {
  args: RecurringRoutine.args,
  play: async ({ canvasElement }) => {
    const expand = within(canvasElement).queryByRole("button", { name: "Expand chat" });
    if (expand !== null) {
      await userEvent.click(expand);
    }
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Routine permissions (3)" }),
    );
  },
};

const WORKSPACE_ROUTINES: readonly RoutineView[] = [
  makeRoutine({
    owner: "routine:r-releases",
    grants: [],
    workspace: {
      role: "editor",
      groups: ["finance"],
      scopes: [],
      by: "priya@acme.com",
      lent: [{ server: "slack", by: "sam@acme.com" }],
    },
  }),
];

export const OwnedByTheWorkspace: Story = {
  args: { ...RecurringRoutine.args, initialRoutines: WORKSPACE_ROUTINES },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Owned by the workspace" }),
    );
  },
};

export const HandingItOver: Story = {
  args: RecurringRoutine.args,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Owned by you" }));
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("button", { name: "Hand it to the workspace…" }));
  },
};

export const PausedWithApprovalCard: Story = {
  args: {
    current: "conv-margin",
    initialRoutines: DEFAULT_ROUTINES,
    view: {
      history: [
        { type: "dipper", text: "Thursday, Dec 3 · 8:00 AM", at: "2026-12-03T13:00:00.000Z" },
        { type: "agent", text: "Gross margin dropped 1.8 pts in Outerwear." },
        {
          type: "dipper",
          text: "Friday, Dec 4 · 8:00 AM — paused: Needs confirmation to publish Weekly sales.",
        },
      ],
      questions: [APPROVAL_QUESTION],
    },
  },
};

export const RecentMenuWithRoutines: Story = {
  args: {
    current: "conv-releases",
    initialRoutines: DEFAULT_ROUTINES,
    view: { history: RECURRING_HISTORY.slice(-4) },
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Recent, unread reply" }),
    );
  },
};

export const PendingOneOffFollowUp: Story = {
  args: {
    current: "conv-returns",
    initialRoutines: [
      ...DEFAULT_ROUTINES,
      makeRoutine({
        id: "r-follow",
        name: "Check returns after sync",
        kind: "one_off",
        schedule: null,
        runAt: "2026-12-07T14:00:00.000Z",
        nextRunAt: "2026-12-07T14:00:00.000Z",
        scheduleInWords: "Once on Dec 7, 2026, 9:00 AM",
        delivery: "always",
        conversation: "conv-returns",
        prompt: "Check whether returns normalized after the overnight sync finished.",
        grants: [],
      }),
    ],
    view: {
      history: [
        { type: "person", text: "Why did returns spike last Tuesday?" },
        {
          type: "agent",
          text: "A carrier return batch landed late Tuesday. Want me to check again tomorrow morning?",
        },
      ],
    },
  },
};
