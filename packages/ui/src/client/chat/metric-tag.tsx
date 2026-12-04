// A metric the agent named (concept/chat.md#metric-definitions): its words, highlighted, with the
// metric's card (components/metric-card.tsx). A tag for a metric the person's groups can't query,
// or one the Cube model doesn't have, shows as its words alone.
import type { ReactNode } from "react";
import {
  MetricCard,
  TagCard,
  useMetrics,
  type MetricTagProps,
} from "../components/metric-card.tsx";

/** The highlight under words that name a metric, in an answer and in the ask box. */
export const TAGGED_WORDS =
  "cursor-help rounded-sm underline decoration-fg-3 decoration-dotted underline-offset-4";

/** The look of tagged words that open a card. */
export const CARD_WORDS = `${TAGGED_WORDS} max-w-full text-left wrap-anywhere hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none`;

export function MetricTag({ member, children }: MetricTagProps): ReactNode {
  const metrics = useMetrics();
  const metric = typeof member === "string" ? metrics.get(member) : undefined;
  if (metric === undefined) {
    return children;
  }
  const words = (
    <button type="button" data-metric={metric.name} className={CARD_WORDS}>
      {children}
    </button>
  );
  return (
    <TagCard words={words}>
      <MetricCard metric={metric} />
    </TagCard>
  );
}
