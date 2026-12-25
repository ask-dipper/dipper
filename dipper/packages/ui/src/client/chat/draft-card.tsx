// The frame a draft's preview is drawn in (concept/metrics.md#adding-a-metric), for a new metric
// a new segment, or a new cube: what it is, its numbers, and how it is defined, as its author wrote it. The
// words come from the preview command's result, never from the agent's.
import type { ReactNode } from "react";
import { spanWords } from "../data/format.ts";

/**
 * The period a preview's numbers cover, in a few words, with its exact days for whoever hovers.
 * A cube whose metrics aren't counted by a date has no days, and is counted over all time.
 */
export function Period({
  days,
}: {
  readonly days: { from: string; to: string } | undefined;
}): ReactNode {
  return (
    <span title={days === undefined ? undefined : `${spanWords(days)}, completed days only`}>
      {days === undefined ? "All time" : "Last 30 days"}
    </span>
  );
}

interface DraftCardProps {
  /** What the draft is of, such as metric. */
  readonly kind: "metric" | "segment" | "cube";
  readonly title: string;
  readonly description: string;
  readonly visibleTo: readonly string[];
  readonly warnings: readonly string[];
  /** How it is defined, as labelled lines of what its author wrote, such as its SQL. */
  readonly definition: readonly (readonly [label: string, text: string])[];
  /** Its numbers, or why the person gets none. */
  readonly children: ReactNode;
}

export function DraftCard(props: DraftCardProps): ReactNode {
  const { kind, title, description, visibleTo, warnings, definition, children } = props;
  // "Draft" already says it isn't published. Who it is for is said only when that isn't
  // everyone, which is when it matters.
  const only = visibleTo.includes("everyone") ? undefined : visibleTo.join(", ");
  return (
    <section
      aria-label={`Draft ${kind}: ${title}`}
      className="flex min-w-0 flex-col gap-4 rounded-card border bg-background p-4 text-body"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <p className="flex flex-wrap items-center gap-2 text-caption">
          <span className="rounded-chip bg-sunken px-2 py-1 font-medium">Draft {kind}</span>
          {only === undefined ? null : (
            <span className="wrap-anywhere text-fg-2">Only for {only}</span>
          )}
        </p>
        <h3 className="text-lead font-semibold wrap-anywhere text-foreground">{title}</h3>
        <p className="text-label text-pretty wrap-anywhere text-fg-2">{description}</p>
      </header>
      {children}
      <dl className="flex min-w-0 flex-col gap-2 rounded-chip bg-sunken px-3 py-2.5">
        {definition.map(([label, text]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-caption font-medium text-fg-3">{label}</dt>
            <dd className="font-mono text-caption leading-snug wrap-anywhere text-foreground">
              {text}
            </dd>
          </div>
        ))}
      </dl>
      {warnings.map((warning) => (
        <p key={warning} className="text-label text-pretty wrap-anywhere text-fg-2">
          {warning}
        </p>
      ))}
    </section>
  );
}

/** Why the person gets no numbers, where the draft would be hidden from their groups. */
export function NoNumbers({ why }: { readonly why: string | undefined }): ReactNode {
  return <p className="text-label text-pretty wrap-anywhere text-fg-2">{why ?? "No numbers."}</p>;
}
