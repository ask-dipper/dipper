// A local desktop for stories and happy-dom. Each render can exercise the production arrangement
// and version checks without a browser connection or another story's edits.
import {
  arrange,
  initialLayout,
  type HomeDesktop,
  type HomeLayout,
  type HomeOffers,
  type HomeThingId,
  type HomeMetrics,
  type HomeBinding,
} from "@dipper/core/browser";
import type { Api } from "../src/client/api.ts";
import type { PageChat } from "../src/client/page-chat.ts";
import { appSummary, liveApp, THEME } from "../test/client/fake-api.ts";
import { SAMPLE_APPS, sampleApi, WEEKLY_SALES } from "./sample.ts";
import { SAMPLE_HUBS } from "./sample-hubs.ts";
import { SAMPLE_HOME_METRICS, sampleHome, tileOf } from "./sample-home-metrics.ts";

export const DESK_NOW = new Date("2026-11-06T19:20:00Z");
const date = (minutes: number): string =>
  new Date(DESK_NOW.getTime() - minutes * 60_000).toISOString();
function conversation(id: string, title: string, minutes: number) {
  return { id, title, updatedAt: date(minutes), createdAt: date(minutes + 1), unread: false };
}
export const DESK_CHAT: PageChat = {
  conversations: [
    {
      ...conversation("c1", "Why did returns go up last week?", 38),
      unread: true,
      preview: "Mostly trail socks. A third of them came back after the weekend.",
    },
    { ...conversation("c2", "Reload November’s ad spend", 20 * 60), waiting: true },
    {
      ...conversation("c3", "Monday sales briefing", 48 * 60),
      unread: true,
      preview: "Wholesale is down again. The other two channels are up.",
    },
    conversation("c4", "Draft Q4 targets by channel", 60 * 73),
    conversation("c5", "Why did we dip?", 60 * 121),
  ],
  ask: () => undefined,
  open: () => undefined,
};

const PEOPLE_APPS = [
  appSummary("weekly-sales", "Weekly sales", { icon: "chart-line", color: "sky" }),
  ...SAMPLE_APPS,
];

export function sampleLayout(): HomeLayout {
  const pins = ["weekly-sales", "daily-pulse", "returns", "hub:sales"].map((id) => ({
    id,
    pinnedAt: date(5400),
  }));
  return initialLayout(
    pins,
    SAMPLE_HOME_METRICS.metrics.map((each) => each.name),
  );
}

interface Options {
  readonly layout?: HomeLayout;
  readonly source?: HomeDesktop["source"];
  readonly canSave?: boolean;
  readonly welcome?: boolean;
  readonly gettingStarted?: boolean;
}

function binding(layout: HomeLayout): HomeBinding[] {
  return layout.items.flatMap((item): HomeBinding[] => {
    if (item.kind !== "component") {
      return [];
    }
    return [
      {
        id: item.id,
        title: "Net revenue over time",
        inputs: WEEKLY_SALES.inputs ?? {},
        values: { ...layout.filters, ...item.inputs },
        applied: [],
        ignored: [],
        shared: ["channel"],
      },
    ];
  });
}

function replaceMetrics(layout: HomeLayout, updated: HomeMetrics): HomeLayout {
  const items = layout.items.filter((each) => each.kind !== "number");
  return updated.metrics.reduce<HomeLayout>(
    (before, { name }, index) =>
      arrange(before, {
        op: "add",
        item: { kind: "number", id: `choice-${String(index)}`, metric: name },
      }),
    { ...layout, items },
  );
}

function layoutCommands({
  layout: initial = sampleLayout(),
  source = "personal",
  canSave = true,
}: Options): Partial<Api> {
  let layout = initial;
  let version = 0;
  let starterVersion = 0;
  let template = initial;
  const home = sampleHome();
  const result = (): HomeDesktop => ({
    layout,
    bindings: binding(layout),
    version,
    starterVersion,
    canSave,
    canSetStarter: canSave,
    source: version ? "personal" : source,
  });
  const list = async (): Promise<HomeMetrics> => {
    const data = await home.listHomeMetrics();
    const choices = [...data.metrics, ...SAMPLE_HOME_METRICS.metrics];
    const names = layout.items.flatMap((item) => (item.kind === "number" ? [item.metric] : []));
    return {
      ...data,
      canChoose: canSave,
      metrics: names.map((name) => choices.find((each) => each.name === name) ?? tileOf(name)),
    };
  };
  return {
    getHomeLayout: async () => Promise.resolve(result()),
    listHomeMetrics: list,
    editHomeLayout: async (previous, changes) => {
      if (previous.version !== version) {
        throw new Error("Home changed in another window.");
      }
      layout = changes.reduce(
        (before, change) => (change.op === "reset" ? template : arrange(before, change)),
        layout,
      );
      version += 1;
      return Promise.resolve(result());
    },
    setHomeStarter: async () => {
      template = layout;
      starterVersion += 1;
      return Promise.resolve(result());
    },
    setHome: async (change) => {
      const updated = await home.setHome(change);
      if (change.metrics !== undefined) {
        layout = replaceMetrics(layout, updated);
      }
      version += 1;
      return list();
    },
  };
}

function tips({ gettingStarted = false, canSave = true }: Options): Partial<Api> {
  const first: HomeThingId[] = ["ask", "pin", "skill", "alert"];
  let offers: HomeOffers = {
    startHidden: false,
    canMark: canSave,
    things: [
      ...first.map((id) => ({ id, tier: "start" as const, hidden: false, done: !gettingStarted })),
      { id: "home-layout", tier: "more", done: false, hidden: false, added: "2026-11-01" },
      { id: "repeat", tier: "more", done: false, hidden: false },
    ],
  };
  return {
    listHomeOffers: async () => Promise.resolve(offers),
    markHomeThing: async (id, state) => {
      offers = {
        ...offers,
        startHidden: offers.startHidden || id === "start",
        things: offers.things.map((item) => (item.id === id ? { ...item, [state]: true } : item)),
      };
      return Promise.resolve(offers);
    },
    listHomeNews: async () =>
      Promise.resolve([
        {
          release: "Latest",
          title: "Make Home your own",
          lines: [
            "Drag shortcuts together to make a folder. Use Add to bring a chart from an app onto Home.",
          ],
        },
      ]),
  };
}

function sampleApps(): Partial<Api> {
  return {
    listApps: async () => Promise.resolve(PEOPLE_APPS),
    listHubs: async () => Promise.resolve(SAMPLE_HUBS),
    listPins: async () => Promise.resolve([]),
    getApp: async (id) => {
      const title = PEOPLE_APPS.find((app) => app.id === id)?.title ?? id;
      return Promise.resolve(liveApp({ ...WEEKLY_SALES, id, title }));
    },
    getHub: async (id) =>
      Promise.resolve({
        id,
        title: "Sales",
        can: { edit: false },
        tabs: [{ app: "weekly-sales", title: "Weekly sales", inputs: {}, unbound: [] }],
      }),
    theme: async () => Promise.resolve(THEME),
    homeRecent: async () =>
      Promise.resolve([
        { id: "weekly-sales", openedAt: date(0) },
        { kind: "hub", id: "sales", openedAt: date(45) },
      ]),
    listHomeWidgets: async () =>
      Promise.resolve([
        {
          app: "weekly-sales",
          appTitle: "Weekly sales",
          component: "rev_trend",
          title: "Net revenue over time",
          kind: "line",
        },
      ]),
    getHomeWidget: async () => Promise.resolve(WEEKLY_SALES),
    homeAttention: async () =>
      Promise.resolve({
        total: 3,
        items: [{ app: "returns", title: "Returns", count: 3, label: "returns to review" }],
        unavailable: [],
      }),
  };
}

export function desktopApi(options: Options = {}, commands: Partial<Api> = {}): Api {
  let first = options.welcome === true;
  return sampleApi({
    ...sampleApps(),
    ...layoutCommands(options),
    ...tips(options),
    refreshHome: async () => Promise.resolve(),
    getHomeGreeting: async () =>
      Promise.resolve({
        unavailable: 0,
        biggest: {
          metric: "sales.returns",
          title: "Returns",
          change: {
            direction: "down",
            amount: -133.75,
            previous: 1046.15,
            verdict: "good",
            text: "12.8%",
          },
        },
      }),
    markHomeGreeting: async () => {
      const show = first;
      first = false;
      return Promise.resolve({ first: show });
    },
    ...commands,
  });
}
