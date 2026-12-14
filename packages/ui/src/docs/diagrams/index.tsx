// Inline build-time diagrams for the docs site (theme-aware, zero-JS, accessible).
import type { ReactNode } from "react";
import { AccessGatesDiagram } from "./access-gates.tsx";
import { AlertsVsRoutinesDiagram } from "./alerts-vs-routines.tsx";
import { ChartTypesDiagram } from "./chart-types.tsx";
import { DraftLifecycleDiagram } from "./draft-lifecycle.tsx";
import { FreshnessDiagram } from "./freshness.tsx";
import { PipelineStagesDiagram } from "./pipeline-stages.tsx";
import { VocabularyDiagram } from "./vocabulary.tsx";
import { WorkbookFlowDiagram } from "./workbook-flow.tsx";

type DiagramRenderer = (props: { label: string }) => ReactNode;

const DIAGRAMS: Record<string, DiagramRenderer> = {
  vocabulary: VocabularyDiagram,
  "access-gates": AccessGatesDiagram,
  "chart-types": ChartTypesDiagram,
  freshness: FreshnessDiagram,
  "draft-lifecycle": DraftLifecycleDiagram,
  "alerts-vs-routines": AlertsVsRoutinesDiagram,
  "pipeline-stages": PipelineStagesDiagram,
  "workbook-flow": WorkbookFlowDiagram,
};

const PREFIX = "diagram:";

/** Extracts the diagram ID from a Markdown image URL like `diagram:vocabulary`. */
export function diagramIdOf(url: string | undefined): string | undefined {
  if (url === undefined || !url.startsWith(PREFIX)) {
    return undefined;
  }
  return url.slice(PREFIX.length);
}

/** Renders a named conceptual diagram inside an accessible figure with its caption. */
export function DiagramFigure({ id, caption }: { id: string; caption: string }): ReactNode {
  const Diagram = DIAGRAMS[id];
  if (Diagram === undefined) {
    throw new Error(`Unknown docs diagram: ${id}`);
  }
  return (
    <figure className="diagram" data-diagram={id}>
      <Diagram label={caption} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
