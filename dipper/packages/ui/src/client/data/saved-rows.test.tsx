// A change a person makes in a list shows at once, and a read of the list that began before the
// change can't undo it, on every page that changes what it lists.
import {
  initialLayout,
  type RoutineView,
  type HomeMetrics,
  type NewToken,
  type TokenInfo,
  DEFAULT_HOME_RANGE,
} from "@dipper/core/browser";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import type { ReactNode } from "react";
import { appSummary, CALENDAR } from "../../../test/client/fake-api.ts";
import { ACME_CUBES } from "../../../stories/sample-data.ts";
import { SAMPLE_HOME_METRICS } from "../../../stories/sample-home-metrics.ts";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { sampleApi } from "../../../stories/sample.ts";
import { RoutinesPage } from "../pages/routines/routines.tsx";
import { AppsPage } from "../pages/apps/apps.tsx";
import { DataPage } from "../pages/data/data.tsx";
import { HomePage } from "../pages/home/home.tsx";
import { MetricsPage } from "../pages/metrics/metrics.tsx";
import { AllTokensSection, TokensSection } from "../pages/settings/tokens.tsx";
import { reportWrote } from "./change-signal.ts";

/** A list on the server. While `held`, each read waits for `release`, then answers as it was asked. */
function server<T>(now: T) {
  let waiting: (() => void)[] | undefined;
  const list = {
    now,
    read: async (): Promise<T> => {
      const answer = structuredClone(list.now);
      if (waiting !== undefined) {
        const held = waiting;
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return answer;
    },
    hold: () => {
      waiting = [];
    },
    release: () => {
      waiting?.forEach((go) => {
        go();
      });
      waiting = undefined;
    },
  };
  return list;
}

const settled = async (): Promise<void> =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const click = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
  await settled();
};
const has = (text: string | RegExp): boolean => screen.queryAllByText(text).length > 0;

const ALERT: RoutineView = {
  id: "low",
  owner: "sam@acme.com",
  name: "Low orders",
  kind: "recurring",
  check: {
    query: { measures: ["orders.count"] },
    sql: "SELECT true AS triggered",
    channel: "email",
    note: null,
    options: {},
    app: null,
  },
  schedule: "0 9 * * *",
  scheduleInWords: "Daily at 9:00 AM",
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-01T14:00:00.000Z",
  updatedAt: "2026-11-01T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
  nextRunAt: null,
};
const PAUSED: RoutineView = { ...ALERT, state: "paused" };
const TOKEN: TokenInfo = {
  id: "t1",
  name: "Nightly",
  start: "dipper_abcd",
  owner: "sam@acme.com",
  createdAt: "2026-10-02T15:00:00.000Z",
  expiresAt: "2026-12-31T15:00:00.000Z",
  lastUsedAt: null,
};
const MADE: NewToken = { ...TOKEN, id: "t2", name: "Laptop", token: "dipper_secret" };
const CUSTOM_DATES: HomeMetrics = {
  ...SAMPLE_HOME_METRICS,
  chosen: true,
  metrics: [],
  range: { operator: "in_last", unit: "week", count: 4, completed: true },
};
const { token: _secret, ...LAPTOP } = MADE;
const [CUBE] = ACME_CUBES.cubes;
const [METRIC] = ACME_METRICS.metrics;
const WORDING = { description: "New words.", aliases: [], file: "sales.yml", warnings: [] };

interface Case {
  readonly name: string;
  readonly list: { readonly hold: () => void; readonly release: () => void };
  readonly page: ReactNode;
  /** Makes the change, which also changes what the server holds. */
  readonly change: () => Promise<void>;
  readonly changed: () => boolean;
}

function routineCase(
  name: string,
  after: RoutineView[],
  change: () => Promise<void>,
  text: string,
): Case {
  const list = server([ALERT]);
  const save = async () => {
    list.now = after;
    return Promise.resolve(PAUSED);
  };
  const api = sampleApi({
    calendar: async () => Promise.resolve(CALENDAR),
    listRoutines: list.read,
    pauseRoutine: save,
    removeRoutine: async () => save().then(() => undefined),
  });
  return { name, list, page: <RoutinesPage api={api} />, change, changed: () => has(text) };
}

function tokenCase(
  name: string,
  everyone: boolean,
  change: () => Promise<void>,
  changed: () => boolean,
): Case {
  const list = server([TOKEN]);
  const api = sampleApi({
    calendar: async () => Promise.resolve(CALENDAR),
    listTokens: list.read,
    createToken: async () => {
      list.now = [TOKEN, LAPTOP];
      return Promise.resolve(MADE);
    },
    revokeToken: async () => {
      list.now = [];
      return Promise.resolve();
    },
  });
  const page = everyone ? (
    <AllTokensSection api={api} />
  ) : (
    <TokensSection api={api} admin={false} />
  );
  return { name, list, page, change, changed };
}
const revoke = async (): Promise<void> => {
  await click("Revoke Nightly");
  await click("Yes, revoke");
};

function homeCase(): Case {
  const list = server(CUSTOM_DATES);
  const api = sampleApi({
    listHomeMetrics: list.read,
    getHomeLayout: async () =>
      Promise.resolve({
        layout: initialLayout(
          [],
          list.now.metrics.map((metric) => metric.name),
        ),
        version: 0,
        starterVersion: 0,
        canSave: true,
        canSetStarter: false,
        bindings: [],
        source: "default",
      }),
    listPins: async () => Promise.resolve([]),
    listApps: async () => Promise.resolve([]),
    homeAttention: async () => Promise.resolve({ items: [], total: 0, unavailable: [] }),
    setHome: async (change) => {
      expect(change).toEqual({ range: DEFAULT_HOME_RANGE });
      list.now = { ...SAMPLE_HOME_METRICS, chosen: true, metrics: [] };
      return Promise.resolve(list.now);
    },
  });
  return {
    name: "Home's dates",
    list,
    page: <HomePage api={api} now={new Date()} />,
    change: async () => {
      await click(/^Dates Last 4 completed weeks/);
      await click("Use default");
    },
    changed: () => has("Last 7 completed days"),
  };
}

function wordingCase(): Case {
  const list = server({ ...ACME_METRICS, can: { ...ACME_METRICS.can, editWording: true } });
  const api = sampleApi({
    listMetrics: list.read,
    listKeptDrafts: async () => Promise.resolve([]),
    setMetricWording: async ({ name, title }) => {
      const words = { ...WORDING, name, title };
      list.now = {
        ...list.now,
        metrics: list.now.metrics.map((metric) =>
          metric.name === name
            ? { ...metric, title: words.title, description: "New words." }
            : metric,
        ),
      };
      return Promise.resolve(words);
    },
  });
  return {
    name: "a metric's wording",
    list,
    page: <MetricsPage api={api} />,
    change: async () => {
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(METRIC?.title ?? "") }));
      await click("Edit wording");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Takings" } });
      await click("Save");
    },
    changed: () => has("Takings") && has("New words."),
  };
}

function iconCase(): Case {
  const list = server(ACME_CUBES);
  const api = sampleApi({
    listCubes: list.read,
    setCubeIcon: async (name, icon) => {
      const cubes = list.now.cubes.map((cube) => (cube.name === name ? { ...cube, icon } : cube));
      list.now = { ...list.now, cubes };
      return Promise.resolve(icon);
    },
  });
  const button = `Change the icon of ${CUBE?.title ?? ""}`;
  return {
    name: "a cube's icon",
    list,
    page: <DataPage api={api} cube={CUBE?.name} />,
    change: async () => {
      await click(button);
      fireEvent.click(screen.getByRole("radio", { name: "Rocket" }));
      await click("Save");
    },
    changed: () =>
      screen.getByRole("button", { name: button }).querySelector(".lucide-rocket") !== null,
  };
}

const OLD = appSummary("old", "Old report", {
  archived: { by: "priya@acme.com", at: "2026-01-06T15:00:00.000Z" },
});
OLD.can.restore = true;
const { archived: _archived, ...BACK } = OLD;

/** The Apps page on its archive, with one archived app. Restoring leaves the live list behind. */
function archivePage() {
  const live = server([appSummary("a", "A")]);
  const list = server([OLD]);
  const api = sampleApi({
    calendar: async () => Promise.resolve(CALENDAR),
    listApps: live.read,
    listArchivedApps: list.read,
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
    restoreApp: async () => {
      list.now = [];
      return Promise.resolve(BACK);
    },
  });
  const page = <AppsPage api={api} person={{ email: "maya@acme.com", editor: true }} />;
  return { live, list, page };
}
/** How many apps the rail counts as listed and as archived. */
const counts = (): string =>
  within(screen.getByRole("navigation", { name: "App lists" }))
    .getAllByRole("link")
    .map((link) => link.lastChild?.textContent)
    .join(" ");

const CASES: readonly (() => Case)[] = [
  () => routineCase("a paused routine", [PAUSED], async () => click("Pause Low orders"), "Paused"),
  () =>
    routineCase(
      "a removed routine",
      [],
      async () => {
        await click("Remove Low orders");
        await click("Yes, remove");
      },
      "You have no routines yet.",
    ),
  () => tokenCase("a revoked token", false, revoke, () => has("You have no tokens yet.")),
  () => tokenCase("anyone's revoked token", true, revoke, () => has("Nobody has a token.")),
  () =>
    tokenCase(
      "a new token",
      false,
      async () => {
        fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Laptop" } });
        await click("Make token");
      },
      () => has("dipper_secret") && has("Laptop") && has("Nightly"),
    ),
  homeCase,
  wordingCase,
  iconCase,
  () => ({
    ...archivePage(),
    name: "a restored app",
    change: async () => click("Restore Old report"),
    changed: () => counts() === "2 0" && has(/Restored Old report/),
  }),
];

beforeEach(() => {
  window.history.replaceState(null, "", "/apps?show=archived");
});

describe("a change to a list", () => {
  it.each(CASES.map((make) => [make().name, make] as const))(
    "shows %s at once",
    async (_name, make) => {
      const { page, change, changed } = make();
      render(page);
      await settled();
      expect(changed()).toBe(false);
      await change();
      expect(changed()).toBe(true);
      act(reportWrote);
      await settled();
      expect(changed()).toBe(true);
    },
  );

  it.each(CASES.map((make) => [make().name, make] as const))(
    "keeps %s when a read from before it comes back late",
    async (_name, make) => {
      const { list, page, change, changed } = make();
      render(page);
      await settled();
      list.hold();
      act(reportWrote);
      await change();
      expect(changed()).toBe(true);
      list.release();
      await settled();
      expect(changed()).toBe(true);
    },
  );
});

describe("the archive", () => {
  it("shows a restored app until the live list has it, and then only once", async () => {
    const { live, page } = archivePage();
    render(page);
    await settled();
    await click("Restore Old report");
    act(reportWrote);
    await settled();
    expect(counts()).toBe("2 0");
    expect(has(/Restored Old report/)).toBe(true);
    live.now = [...live.now, BACK];
    act(reportWrote);
    await settled();
    expect(counts()).toBe("2 0");
    expect(has(/Restored/)).toBe(false);
  });

  it("puts a restored app back in the archive when it is archived again", async () => {
    const { list, page } = archivePage();
    render(page);
    await settled();
    await click("Restore Old report");
    list.now = [{ ...OLD, archived: { by: "sam@acme.com", at: "2026-11-06T15:00:00.000Z" } }];
    act(reportWrote);
    await settled();
    expect(counts()).toBe("1 1");
    expect(has(/Restored/)).toBe(false);
    expect(has(/Archived by sam@acme.com/)).toBe(true);
  });
});

it("links to the metrics from an empty Home in the brand color text can be read in", async () => {
  render(homeCase().page);
  const link = await screen.findByRole("link", { name: "Browse metrics" });
  expect(link.classList.contains("text-brand-strong")).toBe(true);
});
