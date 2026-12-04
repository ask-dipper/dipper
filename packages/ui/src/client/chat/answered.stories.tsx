// What the conversation keeps of the agent's questions once they are answered. Each story is the
// conversation after the answer, with made-up Acme data.
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps, JSX } from "react";
import { AnsweredQuestions } from "./answered.tsx";
import { ActivityLine, AgentAnswer, PersonBubble, ProgressLine } from "./messages.tsx";

const STEPS = [
  { callId: "a", tool: "discover", ok: true },
  { callId: "b", tool: "ask", ok: true },
];

const meta = {
  title: "Chat/Answered questions",
  component: AnsweredQuestions,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="ml-auto flex min-h-screen w-[440px] flex-col gap-4 border-l bg-background p-4">
        <PersonBubble>What&apos;s been our year to date revenue</PersonBubble>
        <ActivityLine steps={STEPS} />
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AnsweredQuestions>;
export default meta;

type Story = StoryObj<typeof meta>;

const TODAY = {
  header: "Today",
  question: "Should year-to-date revenue include today's sales so far?",
  options: [
    {
      label: "Through yesterday (Recommended)",
      description: "Complete days only, from January 1 through yesterday.",
    },
    {
      label: "Include today",
      description: "From January 1 through today, including today's partial sales.",
    },
  ],
};

const CHANNELS = {
  header: "Channels",
  question: "Which channels should I include?",
  multiSelect: true,
  options: [
    { label: "Online store", description: "Shopify web orders" },
    { label: "Wholesale", description: "B2B orders" },
    { label: "Amazon", description: "Marketplace orders" },
  ],
};

const REFUNDS = {
  header: "Refunds",
  question: "Should refunds count against the day of the order or the day of the refund?",
  options: [
    { label: "Day of the order", description: "Matches the weekly sales app." },
    { label: "Day of the refund", description: "Matches the bank statement." },
  ],
};

/** The record, then the agent carrying on. */
function working(args: ComponentProps<typeof AnsweredQuestions>): JSX.Element {
  return (
    <>
      <AnsweredQuestions {...args} />
      <ProgressLine text="Querying the data…" />
    </>
  );
}

/** Just after one click: the record takes the form's place while the agent carries on. */
export const OneQuestion: Story = {
  args: {
    sets: [
      {
        kind: "ask",
        questions: [TODAY],
        answers: [{ question: 0, picked: ["Through yesterday (Recommended)"] }],
      },
    ],
  },
  render: working,
};

/** Later in the conversation, the record still sits between the question and the answer. */
export const WithTheAnswer: Story = {
  args: OneQuestion.args,
  render: (args) => (
    <>
      <AnsweredQuestions {...args} />
      <AgentAnswer
        newest
        text="Net revenue is **$1,842,300** from January 1 through yesterday, up 9% on the same days last year."
      />
    </>
  ),
};

/** Several questions show together, with several choices, a typed answer, and one left blank. */
export const SeveralQuestions: Story = {
  args: {
    sets: [
      {
        kind: "ask",
        questions: [TODAY, CHANNELS, REFUNDS],
        answers: [
          { question: 0, other: "Through the end of last week" },
          { question: 1, picked: ["Online store", "Amazon"] },
        ],
      },
    ],
  },
  render: working,
};
