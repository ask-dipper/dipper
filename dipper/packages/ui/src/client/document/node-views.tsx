// The two parts of a Notebook page that React draws inside the editor: a component, with its
// commentary beside it, and a live metric among the words.
import { parseMetricToken } from "@dipper/core/browser";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { ReactNode } from "react";
import { usePage } from "../page.ts";
import { DocumentComponent } from "./block-body.tsx";
import {
  blockAttributes,
  blockOf,
  ComponentBlock,
  componentOf,
  Metric,
  metricToken,
} from "./document-schema.ts";
import { resolveInlineMetric } from "./inline-metrics.ts";

function ComponentView({ node }: NodeViewProps): ReactNode {
  const component = componentOf(node);
  const bare = node.childCount === 0;
  // One shape with and without commentary, so opening it doesn't draw the chart afresh.
  return (
    <NodeViewWrapper className={bare ? "" : "doc-component-grid"}>
      {/* It can have the focus, so a click in it leaves the caret where it is. */}
      <div contentEditable={false} tabIndex={-1} className="min-w-0 outline-none">
        {component === undefined ? null : <DocumentComponent component={component} />}
      </div>
      <NodeViewContent className={bare ? "hidden" : "doc-aside"} />
    </NodeViewWrapper>
  );
}

/** Whether the editor leaves an event to what is in the block: a chart, a menu, or a handle. */
function leaveToPage({ event }: { readonly event: Event }): boolean {
  const { target } = event;
  if (/^(?:drag(?:over|enter|leave)|drop)$/.test(event.type) || !(target instanceof Element)) {
    return false;
  }
  if (target.closest("input") !== null) {
    return true;
  }
  return !/^(?:copy|cut|paste)$/.test(event.type) && target.closest(".doc-writing") === null;
}

function MetricView({ node }: NodeViewProps): ReactNode {
  const { datasets } = usePage();
  const ref = parseMetricToken(metricToken(node));
  if (ref === undefined) {
    return <NodeViewWrapper as="span">{metricToken(node)}</NodeViewWrapper>;
  }
  const resolved = resolveInlineMetric(ref, datasets);
  return (
    <NodeViewWrapper
      as="span"
      role="button"
      tabIndex={0}
      aria-label={`${resolved.text}, live metric: ${resolved.label}`}
      data-metric={ref.token}
      data-state={resolved.state}
      title={resolved.title}
      className="doc-metric-chip"
    >
      {resolved.text}
    </NodeViewWrapper>
  );
}

export const DocumentComponentNode = ComponentBlock.extend({
  addNodeView: () =>
    ReactNodeViewRenderer(ComponentView, {
      className: "doc-block",
      attrs: ({ node }) => blockAttributes(blockOf(node)),
      stopEvent: leaveToPage,
    }),
});

export const MetricNode = Metric.extend({ addNodeView: () => ReactNodeViewRenderer(MetricView) });
