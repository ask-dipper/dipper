// Renders inline prose (bold, italic, code, and live {{metric:dataset:measure}} tokens) for both
// Notebook editable mounts and Reader/Present views.
import { pathOf, type DatasetResult } from "@dipper/core/browser";
import { Fragment, type ReactNode } from "react";
import Markdown from "react-markdown";
import { MarkdownText } from "../components/markdown.tsx";
import { TagCard, useMetrics } from "../components/metric-card.tsx";
import type { Load } from "../data/load.ts";
import { Link } from "../navigation/location.tsx";
import { usePage } from "../page.ts";
import {
  resolveInlineMetric,
  splitInlineMetricParts,
  type InlineMetricRef,
  type ResolvedInlineMetric,
} from "./inline-metrics.ts";

// As in markdown-shortcuts.ts, a bold or italic span has no space just inside its asterisks, so
// "2 * 3 * 4" stays as typed.
const INLINE_MARKS = /(\*\*[^*\s](?:[^*]*[^*\s])?\*\*|\*[^*\s](?:[^*]*[^*\s])?\*|`[^`]+`)/;

function renderFormattedText(text: string, prefix: string): ReactNode[] {
  return text.split(INLINE_MARKS).map((part, index) => {
    // Splitting on the one group puts the marked spans at the odd places.
    if (index % 2 === 0) {
      return part;
    }
    const key = `${prefix}-${String(index)}`;
    if (part.startsWith("**")) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    return part.startsWith("*") ? (
      <em key={key}>{part.slice(1, -1)}</em>
    ) : (
      <code key={key}>{part.slice(1, -1)}</code>
    );
  });
}

/** Shared summary body for live metric cards in both Reader hover cards and Notebook chip menus. */
export function LiveMetricSummary({
  metricRef,
  resolved,
  showDescription = true,
}: {
  readonly metricRef: InlineMetricRef;
  readonly resolved: ResolvedInlineMetric;
  readonly showDescription?: boolean;
}): ReactNode {
  const metric = useMetrics().get(metricRef.measure);
  return (
    <div className="flex flex-col gap-1.5 text-[13px] wrap-anywhere">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{metric?.title ?? resolved.label}</span>
        <span className="font-semibold text-foreground tabular-nums">{resolved.text}</span>
      </div>
      {showDescription && metric?.description !== undefined ? (
        <p className="line-clamp-3 text-fg-2">{metric.description}</p>
      ) : null}
      <p className="text-[12.5px] text-fg-3">
        Live metric{resolved.dates === undefined ? "" : ` · ${resolved.dates}`}
      </p>
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <span className="truncate font-mono text-[11px] text-fg-3">{metricRef.measure}</span>
        {metric === undefined ? null : (
          <Link
            href={pathOf({ page: "metrics", metric: metric.name })}
            className="shrink-0 text-fg-2 underline"
          >
            Open in Metrics
          </Link>
        )}
      </div>
    </div>
  );
}

function ReaderMetricChip({
  metricRef,
  resolved,
}: {
  readonly metricRef: InlineMetricRef;
  readonly resolved: ResolvedInlineMetric;
}): ReactNode {
  const metric = useMetrics().get(metricRef.measure);
  const label = metric?.title ?? resolved.label;
  const trigger = (
    <button
      type="button"
      data-metric={metricRef.token}
      data-state={resolved.state}
      aria-label={`${resolved.text}, live metric: ${label}`}
      title={resolved.title}
      className="doc-metric-inline"
    >
      {resolved.text}
    </button>
  );
  return (
    <TagCard words={trigger}>
      <LiveMetricSummary metricRef={metricRef} resolved={resolved} />
    </TagCard>
  );
}

function InlineParagraph({ children }: { readonly children?: ReactNode }): ReactNode {
  return <>{children}</>;
}

function AltOnly({ alt }: { readonly alt?: string | undefined }): ReactNode {
  return alt;
}

const INLINE_MARKDOWN_COMPONENTS = { p: InlineParagraph, img: AltOnly };

function renderReaderText(text: string, key: string): ReactNode {
  const body = text.trim();
  if (body === "") {
    return text;
  }
  const lead = /^\s+/.exec(text)?.[0] ?? "";
  const trail = /\s+$/.exec(text)?.[0] ?? "";
  return (
    <Fragment key={key}>
      {lead}
      <Markdown skipHtml components={INLINE_MARKDOWN_COMPONENTS}>
        {body}
      </Markdown>
      {trail}
    </Fragment>
  );
}

/** Splits stored inline Markdown and live metric tokens into React nodes. */
export function renderInlineProse(
  text: string,
  datasets: ReadonlyMap<string, Load<DatasetResult>>,
  editable: boolean,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (const [partIndex, part] of splitInlineMetricParts(text).entries()) {
    if (part.kind === "text") {
      if (editable) {
        nodes.push(...renderFormattedText(part.value, String(partIndex)));
      } else {
        nodes.push(renderReaderText(part.value, `md-${String(partIndex)}`));
      }
      continue;
    }
    const resolved = resolveInlineMetric(part.ref, datasets);
    if (editable) {
      nodes.push(
        <span
          key={`metric-${String(partIndex)}`}
          contentEditable={false}
          role="button"
          tabIndex={0}
          aria-label={`${resolved.text}, live metric: ${resolved.label}`}
          data-metric={part.ref.token}
          data-state={resolved.state}
          title={resolved.title}
          className="doc-metric-chip"
        >
          {resolved.text}
        </span>,
      );
    } else {
      nodes.push(
        <ReaderMetricChip
          key={`metric-${String(partIndex)}`}
          metricRef={part.ref}
          resolved={resolved}
        />,
      );
    }
  }
  return nodes;
}

/** Renders prose in Reader/Present modes with live inline metrics when tokens are present. */
export function InlineProse({ text }: { readonly text: string }): ReactNode {
  const { datasets } = usePage();
  if (!text.includes("{{metric:")) {
    return <MarkdownText text={text} />;
  }
  return (
    <div className="doc-prose-inline [&_a]:underline [&_a]:decoration-line-strong [&_a]:underline-offset-2 hover:[&_a]:decoration-current">
      {renderInlineProse(text, datasets, false)}
    </div>
  );
}
