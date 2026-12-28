import type { Meta, StoryObj } from "@storybook/react-vite";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { sampleKnowledge } from "../../../../stories/sample-knowledge.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { KnowledgePage } from "./knowledge.tsx";

const meta = {
  title: "Pages/What Dipper knows",
  component: KnowledgePage,
  parameters: { layout: "fullscreen" },
  args: {
    session: sampleSession(),
    api: sampleApi(sampleKnowledge),
    now: new Date("2026-11-11T15:00:00.000Z"),
  },
  decorators: [
    (Story) => (
      <PageChatProvider value={DESK_CHAT}>
        <Story />
      </PageChatProvider>
    ),
  ],
} satisfies Meta<typeof KnowledgePage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AboutTheCompany: Story = {};

/** Developers and admins get every kind of entry, more filters, and each entry's history. */
export const AsAnAdmin: Story = { args: { session: MAYA } };

export const AboutYou: Story = { args: { part: "you" } };

/** A Dipper with nothing written down yet. */
export const Empty: Story = {
  args: {
    api: sampleApi({
      ...sampleKnowledge,
      listNotes: async () => Promise.resolve([]),
      listSkills: async () => Promise.resolve([]),
      listEvents: async () => Promise.resolve([]),
      listTerms: async () => Promise.resolve([]),
      getBrandContext: async () => Promise.resolve(null),
    }),
  },
};

/** A workspace from before notes: an admin turns them on once. */
export const NotTurnedOn: Story = {
  args: {
    session: MAYA,
    api: sampleApi({
      ...sampleKnowledge,
      canKeepKnowledge: async () => Promise.resolve(false),
      listNotes: async () => Promise.reject(new Error("Notes need stable IDs.")),
    }),
  },
};
