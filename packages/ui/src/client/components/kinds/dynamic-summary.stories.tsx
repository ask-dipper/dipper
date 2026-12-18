import type { App, DynamicSummary } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { sampleApi, WEEKLY_SALES } from "../../../../stories/sample.ts";
import { storyTheme } from "../../../../stories/theme.ts";
import { AppView, type AppViewProps } from "../../app-view/app-view.tsx";
import type { SendOp } from "../../data/app-edit.ts";
import { updated } from "../edit/ahead.ts";

const summary: DynamicSummary = {
  id: "brief",
  type: "dynamic_summary",
  title: "Sales highlights",
  prompt: "Compare revenue and orders with the previous period. What should we check next?",
  at: { x: 0, y: 0, w: 12, h: 10 },
};
const layout = Array.isArray(WEEKLY_SALES.layout) ? WEEKLY_SALES.layout : [];
const sales: App = {
  ...WEEKLY_SALES,
  layout: [
    summary,
    ...layout.map((card) =>
      card.at === undefined ? card : { ...card, at: { ...card.at, y: card.at.y + 10 } },
    ),
  ],
};
const updatedAt = new Date(Date.now() - 14 * 60_000).toISOString();
const text =
  "**Net revenue rose 9% to $328,400**, even as orders fell 7% to 4,212. Revenue per order rose from $66 to $78.\n\n**Check next:** Did customers buy more items or choose higher-priced products?";
const data = (failed: boolean) =>
  sampleApi({
    summary: async ({ refresh }) => {
      if (refresh === true) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        return { text, updatedAt: new Date().toISOString() };
      }
      return failed
        ? { text, updatedAt, problem: "The summary took too long to update." }
        : { text, updatedAt };
    },
  });

/** Keep summary edits in memory. Neither reading nor refreshing calls a model. */
function Sales({
  editing,
  ...props
}: Pick<AppViewProps, "api" | "theme"> & { editing: boolean }): ReactNode {
  const [app, setApp] = useState(sales);
  const edit: SendOp = async (op, onSaved) => {
    if (op.op === "component.update" && Array.isArray(app.layout)) {
      setApp({
        ...app,
        layout: app.layout.map((card) => (card.id === op.id ? updated(card, op.set) : card)),
      });
      onSaved?.();
    }
    return Promise.resolve();
  };
  return (
    <AppView
      app={app}
      weekStart="monday"
      timezone="America/New_York"
      edit={editing ? edit : undefined}
      onInputsChange={() => undefined}
      {...props}
    />
  );
}

const meta = {
  title: "Components/Dynamic summary",
  parameters: { layout: "fullscreen" },
  args: { editing: false, failed: false },
  render: ({ editing, failed }, { globals }) => (
    <Sales editing={editing} theme={storyTheme(globals)} api={data(failed)} />
  ),
} satisfies Meta<{ editing: boolean; failed: boolean }>;
export default meta;
export const Briefing: StoryObj<typeof meta> = {};
export const Edit: StoryObj<typeof meta> = { args: { editing: true } };
export const RefreshFailed: StoryObj<typeof meta> = { args: { failed: true } };
