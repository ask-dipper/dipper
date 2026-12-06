// The app's layout while an editor drags, resizes, and changes it by hand (concept/apps.md#layout,
// concept/apps.md#hand-edits), next to the same layout as a viewer sees it. A made-up Acme app over
// a fake API: each change updates the story's own components as core's ops would, after a moment.
import {
  type Component,
  blocksOf,
  placedBy,
  withBlocks,
  type App,
  type Column,
  type ThemeResult,
} from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useMemo, useState, type ReactNode } from "react";
import { fakeApi, fakeDatasets } from "../../../test/client/fake-api.ts";
import { updated } from "../components/edit/ahead.ts";
import { AppView } from "../app-view/app-view.tsx";
import {
  BY_CHANNEL,
  CHANNEL,
  NOTES,
  ORDER_TOTALS,
  ORDERS,
  resultOf,
  REVENUE,
  REVENUE_WEEKLY,
  TOTALS,
} from "../../../stories/sample.ts";
import { storyTheme } from "../../../stories/theme.ts";
import type { SendOp } from "../data/app-edit.ts";

const RETURNS: Column = {
  name: "sales.returns",
  title: "Sales Returns",
  shortTitle: "Returns",
  type: "number",
  format: "currency",
  better: "lower",
};
const ORDER_VALUE: Column = {
  name: "orders.average_value",
  title: "Orders Average Value",
  shortTitle: "Average Value",
  type: "number",
  format: "currency",
  better: "higher",
};

/** Four numbers, a chart beside a stack of two, then a section over a full-width chart and a tall table. */
const COMPONENTS: readonly Component[] = [
  {
    id: "rev",
    type: "kpi",
    at: { x: 0, y: 0, w: 3, h: 8 },
    dataset: "totals",
    field: REVENUE.name,
  },
  { id: "ord", type: "kpi", at: { x: 3, y: 0, w: 3, h: 8 }, dataset: "orders", field: ORDERS.name },
  {
    id: "aov",
    type: "kpi",
    at: { x: 6, y: 0, w: 3, h: 8 },
    dataset: "order_value",
    field: ORDER_VALUE.name,
  },
  {
    id: "ret",
    type: "kpi",
    at: { x: 9, y: 0, w: 3, h: 8 },
    dataset: "returns",
    field: RETURNS.name,
  },
  {
    id: "rev_trend",
    type: "line",
    title: "Net revenue by week",
    at: { x: 0, y: 8, w: 8, h: 22 },
    dataset: "revenue_weekly",
    x: "sales.happened_at",
    y: [REVENUE.name],
  },
  {
    id: "channels",
    type: "table",
    title: "Channels",
    at: { x: 8, y: 8, w: 4, h: 12 },
    dataset: "by_channel",
  },
  {
    id: "notes",
    type: "markdown",
    title: "Notes",
    at: { x: 8, y: 20, w: 4, h: 10 },
    text: NOTES,
  },
  { id: "detail", type: "section", title: "By channel and week", at: { x: 0, y: 30, w: 12, h: 3 } },
  {
    id: "rev_channel",
    type: "bar",
    title: "Net revenue by channel",
    at: { x: 0, y: 33, w: 12, h: 16 },
    dataset: "by_channel",
    x: CHANNEL.name,
    y: [REVENUE.name],
  },
  {
    id: "weeks",
    type: "table",
    title: "Every week",
    at: { x: 0, y: 49, w: 12, h: 32 },
    dataset: "revenue_weekly",
  },
];

const MIXED: App = {
  id: "store-overview",
  title: "Store overview",
  description: "A made-up app with every kind of component, to move and resize.",
  datasets: {
    totals: { measures: [REVENUE.name], compare: true },
    orders: { measures: [ORDERS.name], compare: true },
    order_value: { measures: [ORDER_VALUE.name], compare: true },
    returns: { measures: [RETURNS.name], compare: true },
    revenue_weekly: {
      measures: [REVENUE.name],
      timeDimension: { dimension: "sales.happened_at", granularity: "week" },
      compare: true,
    },
    by_channel: { measures: [REVENUE.name, RETURNS.name], dimensions: [CHANNEL.name] },
  },
  layout: [...COMPONENTS],
};

const API = fakeApi({
  runDataset: fakeDatasets({
    totals: TOTALS,
    orders: ORDER_TOTALS,
    order_value: resultOf(
      [ORDER_VALUE],
      [{ [ORDER_VALUE.name]: 77.97 }],
      [{ [ORDER_VALUE.name]: 66.48 }],
    ),
    returns: resultOf([RETURNS], [{ [RETURNS.name]: 11_556 }], [{ [RETURNS.name]: 12_940 }]),
    revenue_weekly: REVENUE_WEEKLY,
    by_channel: BY_CHANNEL,
  }),
  listEvents: async () => Promise.resolve([]),
});

/** How long the story's server takes to answer, so the drop is seen drawn before it does. */
const ANSWER_MS = 300;

const answered = async (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ANSWER_MS);
  });

/** Keeps the inputs out of Storybook's own URL, as a view in a chat does. */
const keepInputs = (): void => undefined;

interface EditedAppProps {
  /** Whether the person can edit the app, and so drag and resize its layout. */
  readonly editor: boolean;
  readonly theme: ThemeResult;
  /** The id of the one component that fills the page, in place of the grid. */
  readonly fill?: string;
}

/** The app laid out on its grid, or with one of its components filling the page. */
function laidOut(components: readonly Component[], fill: string | undefined): App["layout"] {
  const one = components.find(({ id }) => id === fill);
  if (one === undefined) {
    return [...components];
  }
  const { at: _at, ...rest } = one;
  return { fill: rest };
}

/** The app with components of its own, which each gesture changes once the made-up server answers. */
function EditedApp({ editor, theme, fill }: EditedAppProps): ReactNode {
  const [components, setComponents] = useState<readonly Component[]>(COMPONENTS);
  const app = useMemo<App>(
    () => ({ ...MIXED, layout: laidOut(components, fill) }),
    [components, fill],
  );
  const edit = useMemo<SendOp>(
    () => async (op) => {
      await answered();
      if (op.op === "layout.move" || op.op === "layout.resize") {
        setComponents((from) => {
          const blocks = placedBy(blocksOf([...from]), op);
          return blocks === undefined ? from : withBlocks(from, blocks);
        });
      } else if (op.op === "component.update") {
        setComponents((from) =>
          from.map((component) =>
            component.id === op.id ? updated(component, op.set) : component,
          ),
        );
      }
    },
    [],
  );
  return (
    <div className="flex min-h-screen flex-col">
      <AppView
        app={app}
        theme={theme}
        weekStart="monday"
        timezone="America/New_York"
        api={API}
        onInputsChange={keepInputs}
        edit={editor ? edit : undefined}
      />
    </div>
  );
}

const meta = {
  title: "Layout/Editing",
  component: EditedApp,
  parameters: { layout: "fullscreen" },
  args: { editor: true, theme: storyTheme({}) },
  // The series colors of the theme picked in the toolbar.
  render: (args, { globals }) => <EditedApp {...args} theme={storyTheme(globals)} />,
} satisfies Meta<typeof EditedApp>;
export default meta;

type Story = StoryObj<typeof meta>;

/** The app for an editor, with editing on. */
export const Editor: Story = {};

/** The same app for a viewer: no grips, no handles, and nothing to drag. */
export const Viewer: Story = { args: { editor: false } };

/** One chart fills the page: nothing to drag, but its Edit menu all the same. */
export const OneComponentFills: Story = { args: { fill: "rev_trend" } };
