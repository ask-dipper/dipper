// The agent's plan in the chat (concept/chat.md#plans), with made-up Acme data. Each story is a
// conversation partway through a longer job.
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import type { OneRun } from "@dipper/core/browser";
import { AgentAnswer, PersonBubble } from "./messages.tsx";
import { PlanCard } from "./plan.tsx";

const QUEUED: OneRun = {
  id: "run-1",
  job: "klaviyo_check",
  status: "queued",
  queuedAt: "2026-11-18T14:19:30.000Z",
  waiting: {
    place: 1,
    why: "Only one run goes at a time here, and 1 run is ahead of it.",
    behind: [{ id: "r-3", job: "shopify_sessions_dlt_load", status: "running" }],
    startsInSeconds: 240,
  },
};

const getRun = async (): Promise<OneRun> => Promise.resolve(QUEUED);

const meta = {
  title: "Chat/Plan",
  component: PlanCard,
  parameters: { layout: "fullscreen" },
  args: { getRun },
  decorators: [
    (Story) => (
      <div className="ml-auto flex min-h-screen w-[440px] flex-col gap-4 border-l bg-background p-4">
        <PersonBubble>Can you bring in our Klaviyo email data?</PersonBubble>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PlanCard>;
export default meta;

type Story = StoryObj<typeof meta>;

const NEEDS_KEY =
  "Klaviyo needs a key before I can read anything. Enter it in the form below and I'll carry on from there.";

const ALL_IN =
  "Your Klaviyo emails are in Dipper now. Ask me about opens, clicks, or revenue per email, or I can start an app for them.";

/** The plan with the agent's answer under it. */
const answered =
  (text: string): Decorator =>
  (Story) => (
    <>
      <Story />
      <AgentAnswer text={text} />
    </>
  );

const TITLE = "Bring in your Klaviyo data";

/** The plan as the agent first writes it, with its first step under way. */
export const Started: Story = {
  args: {
    plan: {
      title: TITLE,
      steps: [
        { text: "Read how Klaviyo shares its data", status: "running" },
        { text: "Connect to Klaviyo with your key", status: "pending" },
        { text: "Load a week of emails to test", status: "pending" },
        { text: "Load everything for real", status: "pending" },
        { text: "Build an emails table", status: "pending" },
        { text: "Make emails something you can chart", status: "pending" },
      ],
    },
  },
};

/** A step that needs the person says so, and the steps after it wait. */
export const WaitingOnYou: Story = {
  args: {
    plan: {
      title: TITLE,
      steps: [
        { text: "Read how Klaviyo shares its data", status: "done" },
        { text: "Connect to Klaviyo with your key", status: "waiting" },
        { text: "Load a week of emails to test", status: "pending" },
        { text: "Load everything for real", status: "pending" },
        { text: "Build an emails table", status: "pending" },
        { text: "Make emails something you can chart", status: "pending" },
      ],
    },
  },
  decorators: [answered(NEEDS_KEY)],
};

/** A step that is a real run takes its state from the run: here it still waits its turn. */
export const RunInLine: Story = {
  args: {
    plan: {
      title: TITLE,
      steps: [
        { text: "Read how Klaviyo shares its data", status: "done" },
        { text: "Connect to Klaviyo with your key", status: "done" },
        { text: "Load a week of emails to test", status: "running", run: "run-1", queued: true },
        { text: "Load everything for real", status: "pending" },
        { text: "Build an emails table", status: "pending" },
        { text: "Make emails something you can chart", status: "pending" },
      ],
    },
  },
};

/** A failed step stays in the plan, and the later steps stay not started. */
export const Failed: Story = {
  args: {
    plan: {
      title: TITLE,
      steps: [
        { text: "Read how Klaviyo shares its data", status: "done" },
        { text: "Connect to Klaviyo with your key", status: "done" },
        { text: "Load a week of emails to test", status: "failed" },
        { text: "Load everything for real", status: "pending" },
        { text: "Build an emails table", status: "pending" },
        { text: "Make emails something you can chart", status: "pending" },
      ],
    },
  },
};

/** A long analysis plans the same way. */
export const Analysis: Story = {
  args: {
    plan: {
      title: "Why repeat orders fell in October",
      steps: [
        { text: "Compare October with the three months before", status: "done" },
        { text: "Split repeat orders by channel and by product", status: "done" },
        { text: "Check whether new customers changed too", status: "running" },
        { text: "Look at what else happened in October", status: "pending" },
        { text: "Sum up what stands out", status: "pending" },
      ],
    },
  },
};

/** Once every step is done, the plan folds to one line. */
export const AllDone: Story = {
  args: {
    plan: {
      title: TITLE,
      steps: [
        { text: "Read how Klaviyo shares its data", status: "done" },
        { text: "Connect to Klaviyo with your key", status: "done" },
        { text: "Load a week of emails to test", status: "done", run: "run-1" },
        { text: "Load everything for real", status: "done" },
        { text: "Build an emails table", status: "done" },
        { text: "Make emails something you can chart", status: "done" },
      ],
    },
  },
  decorators: [answered(ALL_IN)],
};
