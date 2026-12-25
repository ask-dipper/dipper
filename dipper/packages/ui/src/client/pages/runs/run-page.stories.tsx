import type { WorkRun } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { RunPage } from "./run-page.tsx";

const BEFORE = [
  { id: "customers", task: "command:query.run", state: "done" },
  { id: "grouped", task: "function:builtins.stats.cluster", state: "done" },
  { id: "extra_check", task: "command:query.run", state: "left_out" },
] as const;
const NAMES = { id: "names", task: "command:ai.ask" } as const;
const TELL = { id: "tell_sam", task: "command:inbox.send" } as const;

const RUNNING: WorkRun = {
  ...{ id: "r_1", task: "command:workflow.run", person: "maya@acme.com", stuck: false },
  ...{ createdAt: "2026-12-21T14:00:00.000Z", endedAt: null },
  title: "New customers by group",
  state: "waiting",
  steps: [...BEFORE, { ...NAMES, state: "running" }, { ...TELL, state: "not_started" }],
};

const showing = (run: Partial<WorkRun>) => ({
  api: {
    calendar: async () =>
      Promise.resolve({ timezone: "America/New_York", weekStart: "monday" as const }),
    workGet: async () => Promise.resolve({ ...RUNNING, ...run }),
    workRetry: async () => Promise.resolve(RUNNING),
  },
});

const meta = {
  title: "Pages/Run",
  component: RunPage,
  parameters: { layout: "fullscreen" },
  args: { ...showing({}), id: "r_1" },
} satisfies Meta<typeof RunPage>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Running: Story = {};

export const Asks: Story = {
  args: showing({
    steps: [
      ...BEFORE,
      { ...NAMES, state: "done" },
      { ...TELL, state: "waiting", asks: "Send a message to Sam?", seen: "1" },
    ],
  }),
};

export const Failed: Story = {
  args: showing({
    state: "failed",
    steps: [
      ...BEFORE,
      {
        ...NAMES,
        state: "failed",
        error: "ai.ask: The workspace reached its monthly AI limit. An admin can raise it.",
      },
      { ...TELL, state: "not_started" },
    ],
  }),
};

export const Done: Story = {
  args: showing({
    state: "done",
    steps: [...BEFORE, { ...NAMES, state: "done" }, { ...TELL, state: "done" }],
    result: { note: "Three groups. The largest is one-time gift buyers.", customers: 212 },
  }),
};
