// Try the real dashboard editor on sample data. Only the draft and Undo history are local.
import type { App, Component, ThemeResult } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Undo2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { REVENUE, sampleApi, WEEKLY_SALES } from "../../../stories/sample.ts";
import { storyTheme } from "../../../stories/theme.ts";
import { Button } from "../../vendor/shadcn/button.tsx";
import { AppView } from "../app-view/app-view.tsx";
import type { SendOp } from "../data/app-edit.ts";
import { apply } from "../../../stories/layout-edit.ts";
const sample = sampleApi();
const API = sampleApi({
  runDataset: async (app, dataset, inputs, options) =>
    sample.runDataset(app, options?.sparkline === true ? "revenue_weekly" : dataset, inputs),
});
const START: Component[] = [
  {
    id: "rev",
    type: "kpi",
    title: "Net revenue",
    dataset: "totals",
    field: REVENUE.name,
    format: { compact: true },
    at: { x: 0, y: 0, w: 4, h: 12 },
  },
  {
    id: "ord",
    type: "kpi",
    title: "Orders",
    dataset: "orders",
    field: "orders.count",
    at: { x: 4, y: 0, w: 4, h: 12 },
  },
  {
    id: "notes",
    type: "markdown",
    title: "Reporting period",
    text: "Sales cover the **last eight completed weeks**. Changes are relative to the previous eight weeks.",
    at: { x: 8, y: 0, w: 4, h: 12 },
  },
  { id: "detail", type: "section", title: "Sales breakdown", at: { x: 0, y: 12, w: 12, h: 3 } },
  {
    id: "weekly",
    type: "line",
    title: "Revenue by week",
    dataset: "revenue_weekly",
    x: "sales.happened_at",
    y: [REVENUE.name],
    at: { x: 0, y: 15, w: 8, h: 22 },
  },
  {
    id: "channels",
    type: "table",
    title: "Channels",
    dataset: "by_channel",
    at: { x: 8, y: 15, w: 4, h: 22 },
  },
];

function Editor({ theme }: { theme: ThemeResult }): ReactNode {
  const [history, setHistory] = useState<Component[][]>([]);
  const cards = history.at(-1) ?? START;
  const app = useMemo<App>(
    () => ({
      id: "weekly_sales",
      title: "Weekly sales",
      datasets: {
        ...WEEKLY_SALES.datasets,
        totals: {
          measures: [REVENUE.name],
          compare: true,
          timeDimension: { dimension: "sales.happened_at" },
        },
      },
      layout: cards,
    }),
    [cards],
  );

  const edit = useMemo<SendOp>(
    () => async (op) => {
      setHistory((from) => [...from, apply(from.at(-1) ?? START, op)]);
      await Promise.resolve();
    },
    [],
  );

  return (
    <div className="flex min-h-screen flex-col">
      <AppView
        app={app}
        theme={theme}
        api={API}
        timezone="America/New_York"
        weekStart="monday"
        onInputsChange={() => undefined}
        edit={edit}
        actions={
          history.length ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setHistory((from) => from.slice(0, -1));
              }}
            >
              <Undo2 />
              Undo
            </Button>
          ) : null
        }
      />
    </div>
  );
}
const meta = {
  title: "Prototypes/Manual editing",
  component: Editor,
  parameters: { layout: "fullscreen" },
  args: { theme: storyTheme({}) },
  render: (args, { globals }) => <Editor {...args} theme={storyTheme(globals)} />,
} satisfies Meta<typeof Editor>;
export default meta;
export const EditMenu: StoryObj<typeof meta> = {};
