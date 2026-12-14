// A metric's card (concept/chat.md#metric-definitions): what it means, on hover, or in a popover on
// a touch screen, which has no hover. It opens from a metric the agent named and from a metric's
// name in an app: a KPI's title and a table's header.
import { InspectButton } from "../inspection.tsx";
import { pathOf, type Metric } from "@dipper/core/browser";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../vendor/shadcn/hover-card.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { Link } from "../navigation/location.tsx";
import { useTouch } from "./use-touch.ts";

/** The metrics the person can query, by Cube member. */
export type Metrics = ReadonlyMap<string, Metric>;

/** The metrics by the member each is named for. */
export const metricsByName = (metrics: readonly Metric[]): Metrics =>
  new Map(metrics.map((metric) => [metric.name, metric]));

const NONE: Metrics = new Map();
const MetricsContext = createContext<Metrics>(NONE);
export const MetricsProvider = MetricsContext.Provider;

/** The metrics the person can query, shared by apps, chat and Context. */
export const useMetrics = (): Metrics => useContext(MetricsContext);

/** Unlisted metrics can be linked directly, but never suggested as questions or mentions. */
export function useListedMetrics(): Metrics {
  const metrics = useMetrics();
  return useMemo(
    () => new Map([...metrics].filter(([, metric]) => metric.unlisted !== true)),
    [metrics],
  );
}

/** What a metric means, as the Metrics page says it. */
export function MetricCard({ metric }: { readonly metric: Metric }): ReactNode {
  const Arrow = metric.better === "lower" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <div className="flex flex-col gap-1.5 text-[13px] wrap-anywhere">
      <p className="font-medium text-foreground">{metric.title}</p>
      <p className="text-fg-2">{metric.description ?? "No definition is written for it yet."}</p>
      {metric.nuance === undefined ? null : <p className="text-fg-3">{metric.nuance}</p>}
      {metric.better === undefined ? null : (
        <p className="inline-flex items-center gap-1 text-fg-2">
          <Arrow className="size-3.5" aria-hidden="true" />
          {metric.better === "higher" ? "Higher is better" : "Lower is better"}
        </p>
      )}
      <Link
        href={pathOf({ page: "metrics", metric: metric.name })}
        className="text-[12.5px] text-fg-2 underline"
      >
        Open in Metrics
      </Link>
      <InspectButton id={`metric:${metric.name}`} label="Metric context" />
    </div>
  );
}

interface TagCardProps {
  /** The tagged words, as a button. */
  readonly words: ReactNode;
  /** The card. */
  readonly children: ReactNode;
}

/** Tagged words with their card: on hover, or in a popover on a touch screen. */
export function TagCard({ words, children }: TagCardProps): ReactNode {
  const touch = useTouch();
  if (touch) {
    return (
      <Popover>
        <PopoverTrigger asChild>{words}</PopoverTrigger>
        <PopoverContent>{children}</PopoverContent>
      </Popover>
    );
  }
  return (
    <HoverCard openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>{words}</HoverCardTrigger>
      <HoverCardContent className="w-72">{children}</HoverCardContent>
    </HoverCard>
  );
}

export interface MetricTagProps {
  /** The Cube member, as the agent's tag names it. */
  readonly member?: unknown;
  readonly children?: ReactNode;
}

/** A title in an app that names a metric: it looks as it did, and opens the card. */
const TITLE_WORDS =
  "cursor-help rounded-sm text-left hover:text-foreground focus-visible:bg-sunken focus-visible:text-foreground focus-visible:outline-none";

/** A component's title that names a metric, with the metric's card on hover or a tap. */
export function MetricTitle({ member, children }: MetricTagProps): ReactNode {
  const metric = useMetrics().get(typeof member === "string" ? member : "");
  if (metric === undefined) {
    return children;
  }
  const words = (
    <button type="button" data-metric={metric.name} className={TITLE_WORDS}>
      {children}
    </button>
  );
  return (
    <TagCard words={words}>
      <MetricCard metric={metric} />
    </TagCard>
  );
}

interface MetricHoverProps {
  readonly member: string | undefined;
  /** The control that names the metric, such as a table header's sort button. */
  readonly children: ReactElement;
}

/**
 * A control that names a metric and already does something on a click, with the metric's card
 * on hover. A touch screen, where a tap is the click, gets the control alone.
 */
export function MetricHover({ member, children }: MetricHoverProps): ReactNode {
  const metric = useMetrics().get(member ?? "");
  const touch = useTouch();
  if (metric === undefined || touch) {
    return children;
  }
  return (
    <HoverCard openDelay={400} closeDelay={100}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent className="w-72">
        <MetricCard metric={metric} />
      </HoverCardContent>
    </HoverCard>
  );
}
