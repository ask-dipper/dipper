import type {
  Component,
  CustomComponent,
  DriverTreeComponent,
  DynamicSummary,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { onDemand } from "../../states/on-demand.ts";
import { KpiSkeleton, TableSkeleton } from "../../states/skeleton.tsx";
import type { Drawing } from "./drawing.ts";

export function PendingTile({ component }: { component: Component }): ReactNode {
  return (
    <div data-component={component.id} aria-busy="true" className="h-full rounded-card bg-card p-4">
      {component.type === "markdown" || component.type === "dynamic_summary" ? (
        <KpiSkeleton />
      ) : (
        <TableSkeleton />
      )}
    </div>
  );
}

const { View: TableView } = onDemand(
  async () => (await import("./table.tsx")).TableView,
  PendingTile,
);
const { View: MarkdownView } = onDemand(
  async () => (await import("./markdown.tsx")).MarkdownView,
  PendingTile,
);
const { View: SummaryView } = onDemand(
  async () => (await import("./dynamic-summary.tsx")).SummaryView,
  PendingTile,
);

export const drawSummary = (component: DynamicSummary): Drawing => ({
  view: <SummaryView component={component} />,
});

const { View: DriverTreeView } = onDemand(
  async () => (await import("./driver-tree.tsx")).DriverTreeView,
  PendingTile,
);

export const drawDriverTree = (component: DriverTreeComponent): Drawing => ({
  view: <DriverTreeView component={component} />,
});

const { View: CustomView } = onDemand(
  async () => (await import("./custom/custom-view.tsx")).CustomView,
  PendingTile,
);

export const drawCustom = (component: CustomComponent): Drawing => ({
  view: <CustomView component={component} />,
  answerHeight: "h-72",
});

export const drawTable = (component: Extract<Component, { type: "table" }>): Drawing => ({
  view: <TableView component={component} />,
  answerHeight: "flex max-h-80 flex-col",
});

export const drawMarkdown = (component: Extract<Component, { type: "markdown" }>): Drawing => ({
  view: <MarkdownView component={component} />,
});
