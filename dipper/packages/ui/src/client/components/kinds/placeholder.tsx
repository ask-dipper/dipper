// A sketch's placeholder (concept/apps.md#sketches): its kind's shape in the faintest hatch, with
// its title and the labels it lists, and never a number. It says whether it is ready to promote,
// or is a gap whose metric doesn't exist yet, and shows the callouts pinned to it. An editor asks
// Dipper from it to promote it or to draft the metric it needs. It reads nothing, so it is drawn
// at once.
import type { Component } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useReportDrawn } from "../../data/ready.tsx";
import { usePage } from "../../page.ts";
import { useSketchAsks } from "../sketch-asks.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Frame } from "../frame.tsx";
import { STATUS_CHIP, StatusChip } from "../status-chip.tsx";
import { useEdit } from "../../data/app-edit.ts";
import { StickyNotes } from "../sticky-notes.tsx";
import type { Drawing } from "./drawing.ts";
import { PlaceholderChart } from "./placeholder-shapes.tsx";

type PlaceholderComponent = Extract<Component, { placeholder: unknown }>;

interface StatusProps {
  readonly title: string;
  readonly missing: readonly string[] | undefined;
}

/** "Needs a metric", naming the missing members on hover. For an editor, it asks to draft one. */
function GapChip({ title, missing }: { title: string; missing: readonly string[] }): ReactNode {
  const asks = useSketchAsks();
  const says = {
    className: `${STATUS_CHIP} bg-warning-bg text-warning`,
    title: `Needs ${missing.join(", ")}`,
  };
  return asks === undefined ? (
    <span {...says}>Needs a metric</span>
  ) : (
    <button
      type="button"
      {...says}
      className={`${says.className} cursor-pointer hover:underline`}
      data-dipper-launch=""
      onClick={() => {
        asks.draftMetric(title, missing);
      }}
    >
      Needs a metric
    </button>
  );
}

/** "Ready", and for an editor with the chat a button that asks Dipper to promote it. */
function ReadyChip({ title }: { title: string }): ReactNode {
  const asks = useSketchAsks();
  return (
    <>
      <StatusChip tone="bg-good-bg text-good">Ready</StatusChip>
      {asks === undefined ? null : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-dipper-launch=""
          onClick={() => {
            asks.promote(title);
          }}
        >
          Promote
        </Button>
      )}
    </>
  );
}

/** Whether the placeholder is ready or a gap. Nothing while gaps load. */
function Status({ title, missing }: StatusProps): ReactNode {
  if (missing === undefined) {
    return null;
  }
  return missing.length > 0 ? (
    <GapChip title={title} missing={missing} />
  ) : (
    <ReadyChip title={title} />
  );
}

/** The members the placeholder still needs: none once checked, unknown while that loads. */
function missingOf(component: PlaceholderComponent, gaps: ReturnType<typeof usePage>["gaps"]) {
  if ((component.placeholder.wants ?? []).length === 0) {
    return undefined;
  }
  return gaps === undefined ? undefined : (gaps[component.id] ?? []);
}

function PlaceholderView({ component }: { component: PlaceholderComponent }): ReactNode {
  useReportDrawn(component.id, true);
  const { app, gaps } = usePage();
  const edit = useEdit();
  const missing = missingOf(component, gaps);
  const notes = (app.callouts ?? []).filter(({ on }) => on === component.id);
  return (
    <>
      <Frame
        id={component.id}
        title={component.title}
        status={<Status title={component.title ?? component.id} missing={missing} />}
        gap={missing !== undefined && missing.length > 0}
      >
        <div data-placeholder className="h-full min-h-0" aria-label="Placeholder with no data">
          <PlaceholderChart component={component} />
        </div>
      </Frame>
      {/* Beside the card, not in it: the card cuts off what it holds, and a note hangs over its edge. */}
      <StickyNotes
        notes={notes}
        pinned
        edit={app.sketch === true ? edit : undefined}
        on={component.id}
        pinTitle={component.title ?? component.id}
      />
    </>
  );
}

export const drawPlaceholder = (component: PlaceholderComponent): Drawing => ({
  view: <PlaceholderView component={component} />,
  compact: component.type === "kpi",
});
