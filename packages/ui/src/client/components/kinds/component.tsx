// Draws one of the governed components in its frame, and reports when it has drawn. Each loads,
// fails, and comes back empty or restricted on its own (concept/interface.md#shared-states), and
// a crash while drawing one shows that tile's error instead of taking the page down. How each kind
// is drawn is in this folder.
import type { Component } from "@dipper/core/browser";
import { Suspense, type ReactNode } from "react";
import { useReportDrawn } from "../../data/ready.tsx";
import { Boundary } from "../../states/boundary.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { TableSkeleton, KpiSkeleton } from "../../states/skeleton.tsx";
import { Frame } from "../frame.tsx";
import { drawingOf } from "./index.ts";

export function ComponentView({ component }: { component: Component }): ReactNode {
  const { view, compact = false } = drawingOf(component);
  return (
    <Boundary
      fallback={(retry) => <Crashed component={component} retry={retry} compact={compact} />}
    >
      <Suspense
        fallback={
          <div
            data-component={component.id}
            aria-busy="true"
            className="h-full rounded-card bg-card p-4"
          >
            {component.type === "markdown" ? <KpiSkeleton /> : <TableSkeleton />}
          </div>
        }
      >
        {view}
      </Suspense>
    </Boundary>
  );
}

interface CrashedProps {
  readonly component: Component;
  readonly retry: () => void;
  readonly compact: boolean;
}

/** A tile that crashed while drawing. It counts as drawn, so an export doesn't wait for it. */
function Crashed({ component, retry, compact }: CrashedProps): ReactNode {
  useReportDrawn(component.id, true);
  return (
    <Frame id={component.id} title={component.title}>
      <TileError
        message="Something went wrong while drawing it."
        onRetry={retry}
        compact={compact}
      />
    </Frame>
  );
}
