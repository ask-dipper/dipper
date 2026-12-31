import type { Meta, StoryObj } from "@storybook/react-vite";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { adminSearch, sampleKnowledge } from "../../../../stories/sample-knowledge.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import { never } from "../../../../test/client/fake-api.ts";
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
      <PageChatProvider value={{ ...DESK_CHAT, askAbout: () => undefined }}>
        <Story />
      </PageChatProvider>
    ),
  ],
} satisfies Meta<typeof KnowledgePage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AboutTheCompany: Story = {};

/** Developers and admins get more filters, what changed across entries, and each raw entry. */
export const AsAnAdmin: Story = {
  args: {
    session: MAYA,
    api: sampleApi({
      ...sampleKnowledge,
      searchContext: adminSearch,
      getAlways: async (as = "maya@acme.com") => sampleKnowledge.getAlways(as),
    }),
  },
};

export const AboutYou: Story = { args: { part: "you" } };

/** More than one page, with a source that didn't answer. */
export const MoreToShow: Story = {
  args: {
    api: sampleApi({
      ...sampleKnowledge,
      searchContext: async (query, after) => {
        const { items } = await sampleKnowledge.searchContext(query);
        return after === undefined
          ? { items: items.slice(0, 4), next: "4", unavailable: ["Company calendar"] }
          : { items: items.slice(4), unavailable: [] };
      },
    }),
  },
};

/** A Dipper with nothing written down yet. */
export const Empty: Story = {
  args: {
    api: sampleApi({
      ...sampleKnowledge,
      searchContext: async () => Promise.resolve({ items: [], unavailable: [] }),
      listDrafts: async () => Promise.resolve([]),
    }),
  },
};

export const Loading: Story = {
  args: { api: sampleApi({ ...sampleKnowledge, searchContext: never }) },
};

/** A workspace from before notes: an admin turns them on once. */
export const NotTurnedOn: Story = {
  args: {
    session: MAYA,
    api: sampleApi({
      ...sampleKnowledge,
      canKeepKnowledge: async () => Promise.resolve(false),
      searchContext: async (query) => {
        const { items } = await sampleKnowledge.searchContext(query);
        return {
          items: items.filter(({ type }) => type !== "note"),
          unavailable: ["Workspace notes"],
        };
      },
      listDrafts: async () => Promise.reject(new Error("Notes need stable IDs.")),
    }),
  },
};
