// Home for Acme, the made-up client, in each state a person meets it: with pins and recent apps,
// as a new person with none, while it loads, and with no database behind the server.
import type { AppSummary, MetricList, PinnedApp, RecentApp } from "@dipper/core/browser";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import type { Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { appSummary, failing, never } from "../../../../test/client/fake-api.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { ACME_METRICS } from "../../../../stories/sample-metrics.ts";
import { SAMPLE_HOME_METRICS, sampleHomeMetric } from "../../../../stories/sample-home-metrics.ts";
import { HomePage } from "./home.tsx";

/** Friday afternoon in New York, so the stories never read the real clock. */
const NOW = new Date("2026-11-06T19:20:00.000Z");

const APPS: AppSummary[] = [
  appSummary("weekly-sales", "Weekly sales", {
    description: "Net revenue and orders, week by week",
  }),
  appSummary("daily-pulse", "Daily pulse", { description: "Yesterday at a glance" }),
  appSummary("returns", "Returns", { description: "What comes back, and why" }),
  appSummary("contribution-margin", "Contribution margin", {
    visibility: "restricted",
    groups: ["finance"],
  }),
  appSummary("wholesale", "Wholesale accounts"),
  appSummary("inventory", "Inventory cover", { description: "Weeks of stock left by product" }),
];

const pinned = (...ids: string[]): PinnedApp[] =>
  ids.map((id) => ({ id, pinnedAt: "2026-10-20T15:00:00.000Z" }));

/** Opened this many minutes before NOW. */
const opened = (id: string, minutes: number): RecentApp => ({
  id,
  openedAt: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
});

const RECENT: RecentApp[] = [
  opened("daily-pulse", 0),
  opened("returns", 2),
  opened("weekly-sales", 95),
  opened("contribution-margin", 60 * 26),
  opened("inventory", 60 * 24 * 9),
];

const UPSTREAM = "Pins are kept in the stack's database, and this Dipper has none set.";

/** An Api for Home. Each story gets its own, so their pins don't mix. */
function homeApi(commands: Partial<Api> = {}): Api {
  return sampleApi({
    listApps: async () => Promise.resolve(APPS),
    calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "America/New_York" }),
    listPins: async () => Promise.resolve(pinned("weekly-sales", "daily-pulse", "returns")),
    recentApps: async () => Promise.resolve(RECENT),
    unpinApp: async (app) =>
      Promise.resolve(
        pinned(...["weekly-sales", "daily-pulse", "returns"].filter((id) => id !== app)),
      ),
    ...commands,
  });
}

const meta = {
  title: "Pages/Home",
  component: HomePage,
  parameters: { layout: "fullscreen" },
  args: { api: homeApi(), now: NOW },
} satisfies Meta<typeof HomePage>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Pinned apps, then the apps opened lately. Hover a card to unpin it. */
export const PinsAndRecent: Story = {};

/** Once sessions carry names, the greeting uses the first one. */
export const WithName: Story = { args: { api: homeApi(), name: "Sam Rivera" } };

/** Someone new: no pins and nothing opened yet, so how to pin, and a link to the Apps page. */
export const NewPerson: Story = {
  args: {
    api: homeApi({
      listPins: async () => Promise.resolve([]),
      recentApps: async () => Promise.resolve([]),
    }),
  },
};

/** Nothing pinned, but some apps opened. */
export const OnlyRecent: Story = {
  args: { api: homeApi({ listPins: async () => Promise.resolve([]) }) },
};

/** Pinned apps, and nothing opened in the last 90 days. */
export const OnlyPins: Story = {
  args: { api: homeApi({ recentApps: async () => Promise.resolve([]) }) },
};

const none = (): void => undefined;

/** Changed this many minutes before NOW. */
const talk = (id: string, title: string, minutes: number) => ({
  id,
  title,
  createdAt: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
  updatedAt: new Date(NOW.getTime() - minutes * 60_000).toISOString(),
  unread: false,
});

const CHAT: PageChat = {
  conversations: [
    { ...talk("c0", "Load the shop's orders", 4), waiting: true },
    talk("c1", "Which products are driving returns?", 16),
    talk("c2", "How did last week compare?", 18),
    talk("c3", "Wholesale margin by account, Q3", 60 * 27),
  ],
  ask: none,
  open: none,
};

const withChat =
  (chat: PageChat): Decorator =>
  (Story) => (
    <PageChatProvider value={chat}>
      <Story />
    </PageChatProvider>
  );

const START_THINGS = [
  { id: "ask", tier: "start", done: true, hidden: false },
  { id: "pin", tier: "start", done: true, hidden: false },
  { id: "skill", tier: "start", done: false, hidden: false },
  { id: "alert", tier: "start", done: false, hidden: false },
  { id: "build", tier: "start", done: false, hidden: false },
] as const;

/** A person's first weeks: the things to start with, and what they have done checked off. */
export const GetToKnowDipper: Story = {
  args: {
    api: homeApi({
      listHomeOffers: async () =>
        Promise.resolve({ things: [...START_THINGS], startHidden: false, canMark: true }),
    }),
  },
  decorators: [withChat(CHAT)],
};

/** Later: a few things the person hasn't done, each of which they can hide. */
export const NewThingsToDo: Story = {
  args: {
    api: homeApi({
      listHomeOffers: async () =>
        Promise.resolve({
          things: [
            ...START_THINGS.map((thing) => ({ ...thing, done: true })),
            { id: "repeat", tier: "more", done: false, hidden: false, added: "2026-11-01" },
          ],
          startHidden: false,
          canMark: true,
        }),
    }),
  },
  decorators: [withChat(CHAT)],
};

/** With the chat set up: a box to ask a question, and the conversations to pick back up. */
export const WithChat: Story = { decorators: [withChat(CHAT)] };

/** These hours are local to the viewer. Use Storybook's Mode switch to see the moon, in the phase of that date. */
function skyAt(hour: number): Story {
  return {
    args: { now: new Date(2026, 10, 6, hour), name: "Sam Rivera" },
    decorators: [withChat(CHAT)],
  };
}
export const MorningSky: Story = skyAt(8);
export const MiddaySky: Story = skyAt(12);
export const DuskSky: Story = skyAt(18);
export const OvernightSky: Story = skyAt(22);

/** The moon at 10 PM on a November 2026 night. Use Storybook's Mode switch to see it. */
function moonOn(day: number): Story {
  return {
    args: { now: new Date(2026, 10, day, 22), name: "Sam Rivera" },
    decorators: [withChat(CHAT)],
  };
}
export const MoonNew: Story = moonOn(9);
export const MoonWaxingCrescent: Story = moonOn(13);
export const MoonFirstQuarter: Story = moonOn(17);
export const MoonWaxingGibbous: Story = moonOn(20);
export const MoonFull: Story = moonOn(24);
export const MoonWaningGibbous: Story = moonOn(28);
export const MoonLastQuarter: Story = moonOn(31);
export const MoonWaningCrescent: Story = moonOn(35);

/** With the chat set up, before the person has asked anything. */
export const WithChatNoConversations: Story = {
  decorators: [withChat({ ...CHAT, conversations: [] })],
};

export const Loading: Story = {
  args: { api: homeApi({ listApps: never, calendar: never, listPins: never, recentApps: never }) },
};

const LONG = appSummary(
  "q4-wholesale",
  "Q4 wholesale and marketplace contribution margin by account, channel, and region",
  {
    description:
      "Every wholesale and marketplace account, with returns, fees, and freight taken out before margin",
  },
);

const LONG_HOME_METRICS = {
  ...SAMPLE_HOME_METRICS,
  metrics: SAMPLE_HOME_METRICS.metrics.map((metric, index) =>
    index % 2 === 0
      ? {
          ...metric,
          title: `${metric.title} after discounts, refunds, returns, shipping, and marketplace fees`,
        }
      : metric,
  ),
};

export const LongNames: Story = {
  args: {
    api: homeApi({
      listApps: async () => Promise.resolve([LONG, ...APPS]),
      listPins: async () => Promise.resolve(pinned("q4-wholesale", "weekly-sales", "returns")),
      recentApps: async () => Promise.resolve([opened("q4-wholesale", 5), ...RECENT]),
      listHomeMetrics: async () => Promise.resolve(LONG_HOME_METRICS),
    }),
  },
};

/** No database behind the server: no pins or recent apps, so every app the person can open. */
export const PinsUnavailable: Story = {
  args: {
    api: homeApi({
      listPins: failing(UPSTREAM, "not_set_up"),
      recentApps: failing(UPSTREAM, "not_set_up"),
    }),
  },
};

const LONG_METRICS: MetricList = {
  ...ACME_METRICS,
  metrics: ACME_METRICS.metrics.map((metric, index) =>
    index % 2 === 0
      ? {
          ...metric,
          title: `${metric.title} after discounts, refunds, returns, shipping, and marketplace fees`,
        }
      : metric,
  ),
};

/** Long metric titles wrap to two lines on the tiles and inside the Metrics picker. */
export const LongMetricTitles: Story = {
  args: {
    api: homeApi({
      listMetrics: async () => Promise.resolve(LONG_METRICS),
      listHomeMetrics: async () => Promise.resolve(LONG_HOME_METRICS),
    }),
  },
};

/** Each tile waits for its own number. */
export const MetricsLoading: Story = { args: { api: homeApi({ runHomeMetric: never }) } };

/** One metric the person's groups can't query, and one whose number didn't come. */
export const MetricsRestrictedAndFailed: Story = {
  args: {
    api: homeApi({
      runHomeMetric: async (metric) => {
        if (metric === "customers.new_customers") {
          return failing("You can't query customers.new_customers.", "restricted")();
        }
        return metric === "sales.returns"
          ? failing("Cube didn't answer within 2 minutes.")()
          : sampleHomeMetric(metric);
      },
    }),
  },
};

/** A workspace that names no metrics for Home. */
export const NoMetrics: Story = {
  args: {
    api: homeApi({
      listHomeMetrics: async () => Promise.resolve({ ...SAMPLE_HOME_METRICS, metrics: [] }),
    }),
  },
};

export const AppsFailed: Story = {
  args: { api: homeApi({ listApps: failing("Can't reach Dipper's server.") }) },
};
