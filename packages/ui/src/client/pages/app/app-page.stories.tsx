// A whole app page, drawn from made-up data through a fake API (stories/sample.ts).
import type { App, Column, DatasetResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ApiError } from "../../api.ts";
import { resultOf, sampleApi, WEEKLY_SALES } from "../../../../stories/sample.ts";
import { storyTheme } from "../../../../stories/theme.ts";
import { AppHeading } from "./app-heading.tsx";
import { AppView } from "../../app-view/app-view.tsx";
import { SketchStatus } from "../../app-view/sketch-status.tsx";
import { DraftHeading } from "../../drafts/heading.tsx";
import type { DraftActions } from "../../drafts/use-draft.ts";
import { EditToggle } from "../../layout/edit/mode.tsx";
import { draftView } from "../../../../test/client/fake-api.ts";

/** Keeps the inputs out of Storybook's own URL, as a view in a chat does. */
const keepInputs = (): void => undefined;

const { datasets: DATASETS = {} } = WEEKLY_SALES;

const meta = {
  title: "Pages/App",
  component: AppView,
  parameters: { layout: "fullscreen" },
  args: {
    app: WEEKLY_SALES,
    theme: storyTheme({}),
    weekStart: "monday",
    timezone: "America/New_York",
    api: sampleApi(),
    onInputsChange: keepInputs,
  },
  // The series colors of the theme picked in the toolbar.
  render: (args, { globals }) => (
    <div className="flex min-h-screen flex-col">
      <AppView {...args} theme={storyTheme(globals)} />
    </div>
  ),
} satisfies Meta<typeof AppView>;
export default meta;

type Story = StoryObj<typeof meta>;

export const WeeklySales: Story = {};

/** The web page: the app's heading names it, and each dataset says how complete it is. */
export const OnTheWeb: Story = {
  args: {
    heading: <AppHeading title={WEEKLY_SALES.title} look={{ icon: "globe", color: "sky" }} />,
    api: sampleApi({
      runDataset: async (app, dataset, inputs) => ({
        ...(await sampleApi().runDataset(app, dataset, inputs)),
        asOf: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      }),
    }),
  },
};

/** Every dataset is still running. */
export const Loading: Story = {
  args: {
    api: sampleApi({
      runDataset: async () => new Promise(() => undefined),
    }),
  },
};

/** One dataset fails. Its tiles say why, and the rest of the page still works. */
export const OneDatasetFails: Story = {
  args: {
    api: sampleApi({
      runDataset: async (app, dataset, inputs) =>
        dataset === "revenue_weekly"
          ? Promise.reject(new ApiError("You don't have access to sales.net_revenue."))
          : sampleApi().runDataset(app, dataset, inputs),
    }),
  },
};

/** An app with nothing in it yet. */
export const Empty: Story = {
  args: { app: { id: "new-app", title: "Untitled app", layout: [] } },
};

/** One component fills the page. */
export const OneComponentFills: Story = {
  args: {
    app: {
      id: "revenue",
      title: "Revenue by week",
      datasets: DATASETS,
      layout: {
        fill: {
          id: "rev_trend",
          type: "bar",
          dataset: "revenue_weekly",
          x: "sales.happened_at",
          y: ["sales.net_revenue"],
        },
      },
    },
  },
};

const NOTE =
  "Rates are directional: they divide session counts for events in the selected period, rather than following the same sessions through each step.";

/** A note with no title keeps no room for one: its text starts at the top of its card. */
export const UntitledNote: Story = {
  args: {
    app: {
      id: "notes",
      title: "Notes",
      layout: [
        { id: "untitled", type: "markdown", at: { x: 0, y: 0, w: 6, h: 5 }, text: NOTE },
        {
          id: "titled",
          type: "markdown",
          at: { x: 6, y: 0, w: 6, h: 5 },
          title: "Notes",
          text: NOTE,
        },
      ],
    },
  },
};

const wants = (...members: string[]) => ({ wants: members });

const MOSTLY_REAL_API = sampleApi({
  listGaps: async () => Promise.resolve({ mix: ["customers.is_new"] }),
});

/** A sketch with all but one component promoted. */
const MOSTLY_REAL: App = {
  ...WEEKLY_SALES,
  id: "weekly-sales-part-sketch",
  sketch: true,
  callouts: [
    {
      id: "mix",
      on: "mix",
      text: "Needs a way to tell new customers from returning ones.",
      by: "Dipper",
    },
  ],
  layout: [
    ...(Array.isArray(WEEKLY_SALES.layout) ? WEEKLY_SALES.layout : []),
    {
      id: "mix",
      type: "kpi",
      title: "New customer mix",
      at: { x: 0, y: 52, w: 4, h: 8 },
      placeholder: wants("customers.is_new"),
    },
  ],
};

/** A sketch with all but one component promoted: no Sketch badge, only the placeholder count. */
export const MostlyRealSketch: Story = { args: { api: MOSTLY_REAL_API, app: MOSTLY_REAL } };

/** The sketch's app: every component a placeholder, with callouts on the page and on two cards. */
const SKETCH_APP: App = {
  id: "weekly-sales-sketch",
  title: "Weekly sales",
  sketch: true,
  callouts: [
    {
      id: "goal",
      text: "For the Monday sales meeting: one screen, no scrolling.",
      by: "sam@acme.com",
    },
    {
      id: "yoy",
      on: "trend",
      text: "Compare each week to the same week last year, dashed.",
      by: "Dipper",
    },
    {
      id: "returns",
      on: "ret",
      text: "Needs a returns metric. Acme's model has none yet.",
      by: "Dipper",
    },
  ],
  layout: [
    {
      id: "rev",
      type: "kpi",
      title: "Net revenue",
      at: { x: 0, y: 0, w: 3, h: 8 },
      placeholder: wants("sales.net_revenue"),
    },
    {
      id: "ord",
      type: "kpi",
      title: "Orders",
      at: { x: 3, y: 0, w: 3, h: 8 },
      placeholder: wants("orders.count"),
    },
    {
      id: "aov",
      type: "kpi",
      title: "Average order value",
      at: { x: 6, y: 0, w: 3, h: 8 },
      placeholder: wants("orders.average_order_value"),
    },
    {
      id: "ret",
      type: "kpi",
      title: "Return rate",
      at: { x: 9, y: 0, w: 3, h: 8 },
      placeholder: wants("returns.rate"),
    },
    {
      id: "trend",
      type: "line",
      title: "Net revenue, weekly",
      at: { x: 0, y: 8, w: 8, h: 18 },
      placeholder: {
        wants: ["sales.net_revenue", "sales.happened_at"],
        categories: ["Wk 1", "Wk 3", "Wk 5", "Wk 7", "Wk 9", "Wk 11"],
      },
    },
    {
      id: "chan",
      type: "bar",
      title: "Net revenue by channel",
      horizontal: true,
      at: { x: 8, y: 8, w: 4, h: 18 },
      placeholder: {
        wants: ["sales.net_revenue", "orders.sales_channel"],
        categories: ["Online store", "Amazon", "Wholesale", "Retail"],
      },
    },
    {
      id: "top",
      type: "table",
      title: "Top products",
      at: { x: 0, y: 26, w: 12, h: 15 },
      placeholder: {
        wants: ["products.title", "orders.units", "sales.net_revenue", "returns.rate"],
        categories: [
          "Wool throw, Oat",
          "Cotton quilt, Queen",
          "Linen pillow pair",
          "Kids blanket, Fox",
        ],
      },
    },
  ],
};

// The model has no returns cube yet, so the two placeholders that want one are gaps.
const SKETCH_API = sampleApi({
  listGaps: async () => Promise.resolve({ ret: ["returns.rate"], top: ["returns.rate"] }),
});

/** A sketch: the page's shape with no data, every component a placeholder (concept/apps.md#sketches). */
export const Sketch: Story = { args: { api: SKETCH_API, app: SKETCH_APP } };

/** Sends nowhere: a story's edits change nothing. */
const sendNowhere = async (): Promise<void> => Promise.resolve();

/**
 * A sketch being edited, with a note as long as one can be on its smallest card: the note hangs
 * over the card's bottom edge, with its text, its buttons, and the card's title all in view.
 */
export const SketchWithLongCallout: Story = {
  args: {
    api: SKETCH_API,
    edit: sendNowhere,
    app: {
      ...SKETCH_APP,
      id: "weekly-sales-sketch-long-callout",
      callouts: [
        ...(SKETCH_APP.callouts ?? []),
        {
          id: "latency",
          on: "aov",
          text: "Average order value here is net of discounts and returns, which Acme's finance team reports gross. Check which one the Monday meeting expects before promoting this, since the two differ by about a tenth in a sale week and the gap would read as a drop.",
          by: "Dipper",
        },
      ],
    },
  },
};

const number = (name: string): Column => ({ name, title: name, type: "number" });

/** Today so far beside the usual amount by this hour, and the last two weeks, newest first. */
const PACING_ROWS: Readonly<Record<string, DatasetResult>> = {
  pace: resultOf(["revenue_today", "revenue_usual", "orders_today", "orders_usual"].map(number), [
    { revenue_today: 518_917, revenue_usual: 531_677, orders_today: 1_920, orders_usual: 1_781 },
  ]),
  by_week: resultOf(
    [number("discount_rate")],
    [{ discount_rate: 0.352 }, { discount_rate: 0.371 }],
  ),
};

/**
 * KPIs that compare with a value they name instead of an earlier period: another column, a fixed
 * number, and another row. Today's numbers compare this way, since a period's comparison stops
 * at yesterday.
 */
export const KpisComparedWithAnyValue: Story = {
  args: {
    app: {
      id: "todays-pacing",
      title: "Today's pacing",
      datasets: {
        pace: { source: "derived", sql: "SELECT 1" },
        by_week: { source: "derived", sql: "SELECT 2" },
      },
      layout: [
        {
          id: "revenue",
          type: "kpi",
          title: "Net revenue today",
          at: { x: 0, y: 0, w: 4, h: 8 },
          dataset: "pace",
          field: "revenue_today",
          format: { style: "currency", decimals: 0 },
          better: "higher",
          compare: { field: "revenue_usual", label: "usual by 10 AM" },
        },
        {
          id: "orders",
          type: "kpi",
          title: "Orders today",
          at: { x: 4, y: 0, w: 4, h: 8 },
          dataset: "pace",
          field: "orders_today",
          better: "higher",
          compare: { value: 1_800, label: "target by 10 AM" },
        },
        {
          id: "discount",
          type: "kpi",
          title: "Discount rate this week",
          at: { x: 8, y: 0, w: 4, h: 8 },
          dataset: "by_week",
          field: "discount_rate",
          format: { style: "percent", decimals: 1 },
          better: "lower",
          compare: { row: 2, label: "the week before" },
        },
      ],
    },
    api: sampleApi({
      runDataset: async (_app, dataset) =>
        Promise.resolve(PACING_ROWS[dataset] ?? resultOf([], [])),
    }),
  },
};

/** The moment `minutes` ago on New York's clock, as Cube writes a time: with no offset. */
function clockAgo(minutes: number): string {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(Date.now() - minutes * 60_000));
  return `${clock.replace(" ", "T")}.000`;
}

/** KPIs whose value isn't a number: a time with how long ago it was, a day, and text. */
export const KpisWithOneValue: Story = {
  args: {
    app: {
      id: "freshness",
      title: "Today's pacing",
      datasets: { latest: { source: "derived", sql: "SELECT 1" } },
      layout: [
        {
          id: "latest_order",
          type: "kpi",
          title: "Latest order in the data",
          at: { x: 0, y: 0, w: 4, h: 8 },
          dataset: "latest",
          field: "ordered_at",
          ago: true,
        },
        {
          id: "first_day",
          type: "kpi",
          title: "Data starts on",
          at: { x: 4, y: 0, w: 4, h: 8 },
          dataset: "latest",
          field: "first_day",
        },
        {
          id: "top_product",
          type: "kpi",
          title: "Top product today",
          at: { x: 8, y: 0, w: 4, h: 8 },
          dataset: "latest",
          field: "top_product",
        },
      ],
    },
    api: sampleApi({
      runDataset: async () =>
        Promise.resolve(
          resultOf(
            [
              { name: "ordered_at", title: "ordered_at", type: "time" },
              { name: "first_day", title: "first_day", type: "time" },
              { name: "top_product", title: "top_product", type: "string" },
            ],
            [
              {
                ordered_at: clockAgo(12),
                first_day: "2024-03-01T00:00:00.000",
                top_product: "Heathered Oat Throw Blanket",
              },
            ],
          ),
        ),
    }),
  },
};

/** Asks for nothing: a story's draft buttons change nothing. */
const doNothing = (): void => undefined;

const DRAFT_ACTIONS: DraftActions = {
  busy: false,
  problem: undefined,
  undo: doNothing,
  undoLast: doNothing,
  edit: sendNowhere,
  publish: doNothing,
  discard: doNothing,
};

const CHANGE = { by: "maya@acme.com", at: "2026-11-10T17:30:00.000Z" };

/**
 * An editor on the web page, editing a sketch's draft: Undo, Review, Done, and Publish end the
 * heading's row, the sketch's label follows the Draft mark, and the filters have a row of their own.
 */
export const EditingADraft: Story = {
  args: {
    api: MOSTLY_REAL_API,
    app: MOSTLY_REAL,
    edit: sendNowhere,
    canEdit: true,
    heading: (
      <DraftHeading
        view={draftView(MOSTLY_REAL, {
          changes: ["c1", "c2", "c3", "c4"].map((id) => ({
            id,
            summary: "move a card",
            ...CHANGE,
          })),
        })}
        title={WEEKLY_SALES.title}
        timezone="America/New_York"
        actions={DRAFT_ACTIONS}
        heading={<AppHeading title={WEEKLY_SALES.title} look={{ icon: "globe", color: "sky" }} />}
        status={<SketchStatus edit={sendNowhere} />}
        toggle={<EditToggle show on onChange={doNothing} quiet />}
      />
    ),
  },
};
