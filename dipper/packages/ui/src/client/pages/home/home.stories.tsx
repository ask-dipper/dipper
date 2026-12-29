// Exercise the shipped page, including the same Add menu, windows and placement rules.
import {
  arrange,
  homeTileAt,
  initialLayout,
  type HomeLayout,
  type HomeTile,
} from "@dipper/core/browser";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import {
  DESK_CHAT,
  DESK_NOW,
  desktopApi,
  sampleLayout,
} from "../../../../stories/sample-desktop.ts";
import { SAMPLE_HOME_METRICS, sampleHomeMetric } from "../../../../stories/sample-home-metrics.ts";
import { personalSteps, setupSteps } from "../../../../stories/sample-steps.ts";
import { appSummary, failing, never } from "../../../../test/client/fake-api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { HomePage } from "./home.tsx";

const withChat =
  (chat: PageChat): Decorator =>
  (Story) => (
    <PageChatProvider value={chat}>
      <Story />
    </PageChatProvider>
  );
const chat = withChat(DESK_CHAT);
const empty = withChat({ ...DESK_CHAT, conversations: [] });

function chartDesk(): HomeLayout {
  const page = sampleLayout();
  const arranged = arrange(page, { op: "file", id: "pin-4", into: "pin-2" });
  const labeled = arrange(arranged, { op: "rename", id: "folder-1", name: "Sales" });
  const item = {
    kind: "component",
    app: "weekly-sales",
    component: "rev_trend",
    id: "trend",
  } as const;
  const roomy = arrange(labeled, { op: "remove", id: "chats" });
  return arrange(roomy, { op: "add", item, x: 4, y: 4, w: 4, h: 2 });
}
const MANY_APPS = [
  appSummary("shopify", "Shopify Intraday", { icon: "chart-column", color: "sky" }),
  appSummary("forecast", "Forecast"),
  appSummary("warehouse", "Warehouse Hub", { color: "teal" }),
  ...[
    "Executive Summary",
    "Sale Moments",
    "Returns",
    "Wholesale",
    "Inventory Cover by Warehouse",
    "Daily Pulse",
    "Ad Spend",
    "Gifting",
    "Retail",
  ].map((title) => appSummary(title.toLowerCase().replaceAll(" ", "-"), title)),
];
function recentSizes(): HomeTile[] {
  const sizes = [
    { x: 0, y: 0, w: 4, h: 1 },
    { x: 4, y: 0, w: 8, h: 1 },
    { x: 0, y: 1, w: 4, h: 2 },
    { x: 4, y: 1, w: 2, h: 2 },
    { x: 6, y: 1, w: 6, h: 2 },
    { x: 0, y: 3, w: 2, h: 1 },
  ];
  return sizes.map((at, index) =>
    homeTileAt({ kind: "recents", id: `recent-${String(index)}` }, at),
  );
}
function full(): HomeLayout {
  const layout = chartDesk();
  const items: HomeTile[] = [...layout.items];
  for (let slot = 0; slot < 72; slot += 1) {
    const x = slot % 12;
    const y = Math.floor(slot / 12);
    if (
      items.some((tile) => x >= tile.x && y >= tile.y && x < tile.x + tile.w && y < tile.y + tile.h)
    ) {
      continue;
    }
    const target =
      ["weekly-sales", "returns", "daily-pulse", "wholesale", "inventory-cover"][slot % 5] ??
      "returns";
    items.push(homeTileAt({ kind: "app", target, id: `extra-${String(slot)}` }, { x, y }));
  }
  return { ...layout, items };
}
const meta = {
  title: "Pages/Home",
  component: HomePage,
  parameters: { layout: "fullscreen" },
  args: { api: desktopApi(), now: DESK_NOW },
} satisfies Meta<typeof HomePage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const HillsDesktop: Story = {
  decorators: [chat],
  args: { api: desktopApi({ layout: chartDesk() }) },
};
const quiet = async () => Promise.resolve({ items: [], unavailable: [], total: 0 });
export const FirstVisitTeam: Story = {
  decorators: [empty],
  args: {
    api: desktopApi({ source: "team", steps: personalSteps() }, { homeAttention: quiet }),
  },
};
export const FirstVisitEmpty: Story = {
  decorators: [empty],
  args: {
    api: desktopApi(
      {
        source: "default",
        layout: initialLayout([], []),
        steps: setupSteps("chat"),
      },
      { homeAttention: quiet },
    ),
  },
};
export const SlowMorning: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      { layout: chartDesk() },
      {
        runDataset: never,
        runHomeMetric: async (name) => (name === "orders.count" ? never() : sampleHomeMetric(name)),
      },
    ),
  },
};
export const FailedAndLate: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      { layout: chartDesk() },
      {
        runDataset: failing("Couldn’t reach the warehouse."),
        runHomeMetric: async (name) =>
          name === "orders.count"
            ? failing("Couldn’t read orders.")()
            : { ...(await sampleHomeMetric(name)), asOf: "2026-11-05T09:00:00Z" },
        homeAttention: async () =>
          Promise.resolve({
            items: [],
            total: 0,
            unavailable: [{ app: "returns", title: "Returns" }],
          }),
      },
    ),
  },
};
export const GoneThings: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      { layout: chartDesk() },
      {
        getHomeWidget: failing("This app no longer has that chart.", "not_found"),
        getApp: failing("This app isn’t available to you.", "restricted"),
        runHomeMetric: async (name) =>
          name === "orders.count"
            ? failing("You can’t see orders anymore.", "restricted")()
            : sampleHomeMetric(name),
      },
    ),
  },
};
export const FullDesk: Story = {
  decorators: [chat],
  args: { api: desktopApi({ layout: full() }) },
};
export const AllCaughtUp: Story = {
  decorators: [empty],
  args: {
    api: desktopApi({ steps: { news: [] } }, { homeAttention: quiet }),
  },
};
/** Every step is done, at the shortest, narrowest and smallest the widget is likely to be. */
export const SmallAllDone: Story = {
  decorators: [chat],
  args: {
    api: desktopApi({
      layout: {
        ...sampleLayout(),
        items: [
          homeTileAt({ kind: "tips", id: "short" }, { x: 4, y: 0, w: 3, h: 1 }),
          homeTileAt({ kind: "tips", id: "low" }, { x: 4, y: 1, w: 4, h: 2 }),
          homeTileAt({ kind: "tips", id: "narrow" }, { x: 8, y: 0, w: 3, h: 4 }),
        ],
      },
    }),
  },
};
/** The shortest and narrowest the first steps can be. */
export const SmallSteps: Story = {
  decorators: [chat],
  args: {
    api: desktopApi({
      layout: {
        ...sampleLayout(),
        items: [
          homeTileAt({ kind: "tips", id: "short" }, { x: 4, y: 0, w: 4, h: 1 }),
          homeTileAt({ kind: "tips", id: "narrow" }, { x: 8, y: 0, w: 3, h: 4 }),
        ],
      },
      steps: personalSteps("ask"),
    }),
  },
};
export const WithRecentApps: Story = {
  decorators: [chat],
  args: {
    api: desktopApi({
      layout: arrange(sampleLayout(), { op: "add", item: { kind: "recents", id: "recent" } }),
    }),
  },
};
/** More recent apps than one row holds, at several sizes. */
export const ManyRecentApps: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      { layout: { ...sampleLayout(), items: recentSizes() } },
      {
        listApps: async () => Promise.resolve(MANY_APPS),
        homeRecent: async () =>
          Promise.resolve(MANY_APPS.map(({ id }) => ({ id, openedAt: DESK_NOW.toISOString() }))),
      },
    ),
  },
};
export const WithoutChat: Story = {};
export const WithoutDatabase: Story = {
  decorators: [empty],
  args: {
    api: desktopApi(
      { canSave: false, layout: initialLayout([], ["orders.count"]) },
      {
        listPins: failing("This workspace has no database.", "not_set_up"),
        homeAttention: quiet,
      },
    ),
  },
};
export const LongNames: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      {},
      {
        listApps: async () =>
          Promise.resolve([
            appSummary("weekly-sales", "Weekly sales, including taxes, shipping and refunds"),
          ]),
        listHomeMetrics: async () =>
          Promise.resolve({
            ...SAMPLE_HOME_METRICS,
            metrics: SAMPLE_HOME_METRICS.metrics.map((each) => ({
              ...each,
              title: `${each.title} including taxes, shipping and refunds`,
            })),
          }),
      },
    ),
  },
};
export const Loading: Story = { args: { api: desktopApi({}, { getHomeLayout: never }) } };
export const ServerUnavailable: Story = {
  args: { api: desktopApi({}, { getHomeLayout: failing("Couldn’t reach the server.") }) },
};

function scene(sky: HomeLayout["sky"], wallpaper: HomeLayout["scene"]): Story {
  return {
    decorators: [chat],
    args: { api: desktopApi({ layout: { ...sampleLayout(), sky, scene: wallpaper } }) },
  };
}
export const MorningSky = scene("morning", "sky");
export const MiddayPond = scene("noon", "pond");
export const DuskSky = scene("dusk", "hills");
export const MorningMountains = scene("morning", "mountains");
export const MiddayForest = scene("noon", "forest");
export const DuskDunes = scene("dusk", "dunes");
export const MiddaySeaside = scene("noon", "seaside");
export const MorningSnow = scene("morning", "snow");
export const DuskCity = scene("dusk", "city");

const atWidth =
  (width: number): Decorator =>
  (Story) => (
    <div style={{ width }}>
      <Story />
    </div>
  );
export const NarrowWindow: Story = {
  decorators: [chat, atWidth(820)],
  args: { api: desktopApi({ layout: chartDesk() }) },
};
export const LargeMonitor: Story = {
  decorators: [chat, atWidth(2560)],
  args: { api: desktopApi({ layout: chartDesk() }) },
};

const ASKED = [
  "Do you have Slack access?",
  "We have some notes, right?",
  "For the 18 sources with recorded history, preview loading one more month of each",
  "Run a dbt build and tell me whether it succeeds. Don’t start anything else",
  "Can you stop the couple of load jobs I started?",
  "List my saved events with their dates. Don’t change anything",
  "Which channels grew last month?",
  "Compare new customers by region",
];
/** The widget at its first size, with more long names than fit. */
export const ManyConversations: Story = {
  decorators: [
    withChat({
      ...DESK_CHAT,
      conversations: ASKED.map((title, index) => {
        const at = new Date(DESK_NOW.getTime() - (4 + index * 14) * 3_600_000).toISOString();
        return { id: `asked-${String(index)}`, title, createdAt: at, updatedAt: at, unread: false };
      }),
    }),
  ],
  args: {
    api: desktopApi({
      layout: {
        ...sampleLayout(),
        items: [homeTileAt({ kind: "chats", id: "chats" }, { x: 4, y: 2 })],
      },
    }),
  },
};

export const InProgressWork: Story = {
  decorators: [chat],
  args: {
    api: desktopApi(
      {
        layout: arrange(arrange(sampleLayout(), { op: "remove", id: "chats" }), {
          op: "add",
          item: { id: "work", kind: "work" },
          x: 4,
          y: 4,
          w: 4,
          h: 2,
        }),
      },
      {
        listWork: async () =>
          Promise.resolve({
            work: [
              {
                id: "r_motion",
                task: "skill:rebuild-a-tool",
                title: "Rebuild Motion",
                person: "maya@acme.com",
                state: "waiting",
                stuck: false,
                createdAt: "2026-11-05T14:00:00Z",
                updatedAt: "2026-11-06T18:45:00Z",
                endedAt: null,
                summary: "Custom app v1 drafted; next step is adding the cohort filter.",
                stepsDone: 3,
                stepsTotal: 6,
              },
              {
                id: "r_klaviyo",
                task: "skill:build-a-pipeline",
                title: "Connect Klaviyo",
                person: "maya@acme.com",
                state: "waiting",
                stuck: true,
                createdAt: "2026-11-04T14:00:00Z",
                updatedAt: "2026-11-06T16:00:00Z",
                endedAt: null,
                summary: "Waiting on API key permissions to finish loading profiles.",
                stepsDone: 1,
                stepsTotal: 4,
              },
            ],
          }),
      },
    ),
  },
};
