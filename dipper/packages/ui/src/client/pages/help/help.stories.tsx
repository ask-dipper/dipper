import { buttonOf, NEWS, pictureOf, type UsageStatus } from "@dipper/core/browser";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import { DESK_CHAT } from "../../../../stories/sample-desktop.ts";
import { personalSteps, SAMPLE_NEWS, setupSteps } from "../../../../stories/sample-steps.ts";
import { MAYA, sampleApi, sampleSession } from "../../../../stories/sample.ts";
import { failing, never } from "../../../../test/client/fake-api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { HelpPage } from "./help.tsx";

const OWN: UsageStatus = {
  month: "2026-11",
  spentUsd: 3.2,
  yours: true,
  fairUseUsd: null,
  ceilingUsd: null,
  percentOfCeiling: null,
  overageUsd: 0,
  perPersonUsd: null,
  yourLimitUsd: 20,
  host: null,
  canRaiseWorkspace: false,
};
const withChat: Decorator = (Story) => (
  <PageChatProvider value={DESK_CHAT}>
    <Story />
  </PageChatProvider>
);

const meta = {
  title: "Pages/Help",
  component: HelpPage,
  parameters: { layout: "fullscreen" },
  args: {
    session: sampleSession(),
    api: sampleApi({
      getHomeSteps: async () => Promise.resolve(personalSteps("ask", "pin")),
      usageStatus: async () => Promise.resolve(OWN),
    }),
  },
} satisfies Meta<typeof HelpPage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NewPerson: Story = { decorators: [withChat] };

/** Before chat is on, there is nothing to ask and no AI use. */
export const AdminDayOne: Story = {
  args: {
    session: MAYA,
    api: sampleApi({
      getHomeSteps: async () => Promise.resolve({ ...setupSteps(), news: SAMPLE_NEWS.slice(1) }),
      usageStatus: failing("This workspace has no database.", "not_set_up"),
    }),
  },
};

/** Every step is done, and the person is close to their limit. */
export const NearTheLimit: Story = {
  decorators: [withChat],
  args: {
    api: sampleApi({
      getHomeSteps: async () => Promise.resolve({ news: SAMPLE_NEWS }),
      usageStatus: async () => Promise.resolve({ ...OWN, spentUsd: 18.4 }),
    }),
  },
};

/** Every piece of news there is now, each with its picture. */
export const EveryPieceOfNews: Story = {
  decorators: [withChat],
  args: {
    api: sampleApi({
      getHomeSteps: async () =>
        Promise.resolve({
          news: NEWS.flatMap((news) => {
            const { added, title, about } = news;
            const button = buttonOf(news, true);
            return button ? [{ added, title, about, picture: pictureOf(news), button }] : [];
          }),
        }),
      usageStatus: async () => Promise.resolve(OWN),
    }),
  },
};

export const Loading: Story = {
  args: { api: sampleApi({ getHomeSteps: never, usageStatus: never }) },
};

export const Failed: Story = {
  args: {
    api: sampleApi({
      getHomeSteps: failing("access.yaml has a problem.", "invalid_file"),
      usageStatus: async () => Promise.resolve(OWN),
    }),
  },
};
