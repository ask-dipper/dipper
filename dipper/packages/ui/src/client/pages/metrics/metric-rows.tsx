// The list of metrics, the search box and area pills above it, and what the list says when it has
// nothing to show.
import { DEFAULT_METRIC_ICON, nameInWords, type Metric } from "@dipper/core/browser";
import { BookOpenIcon } from "lucide-react";
import { memo, useEffect, useRef, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Bird } from "../../brand/bird.tsx";
import { SearchBox } from "../../components/search-box.tsx";
import { DraftMark } from "../../components/draft-mark.tsx";
import type { Browse } from "./browse.ts";
import type { MetricDraftRow } from "./draft-detail.tsx";
import { CARD } from "../../components/card-style.ts";
import { Tag } from "../../components/tag.tsx";
import { Pill } from "../../components/pill.tsx";
import { IconTile } from "./parts.tsx";
import { areaOf } from "../../data/metric-area.ts";
import { useWording } from "../../wording/level.tsx";
import { METRICS } from "../../wording/metrics.ts";

const MetricRow = memo(function MetricRow(props: {
  metric: Metric;
  current: boolean;
  onPick: (name: string) => void;
}): ReactNode {
  const { metric, current, onPick } = props;
  return (
    <li>
      <button
        type="button"
        data-metric={metric.name}
        aria-current={current ? "true" : undefined}
        onClick={() => {
          onPick(metric.name);
        }}
        className={cn(
          "-outline-offset-3 flex w-full items-center gap-3.5 px-5 py-3 text-left transition-colors",
          current ? "bg-selected" : "hover:bg-hover",
        )}
      >
        <IconTile name={metric.icon} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <strong className="text-body font-semibold text-foreground">{metric.title}</strong>
            {metric.unlisted === true ? <Tag>Unlisted</Tag> : null}
            {/* Another metric has the title, so the area tells the two apart. */}
            {metric.sharesTitleWith === undefined ? null : <Tag>{nameInWords(areaOf(metric))}</Tag>}
          </span>
          {metric.description === undefined ? null : (
            <span className="truncate text-caption text-fg-2">{metric.description}</span>
          )}
        </span>
      </button>
    </li>
  );
});

/** A metric's draft, with its Draft mark, and whether it is new or changes a published metric. */
function DraftRow(props: { row: MetricDraftRow; open: boolean; onOpen: () => void }): ReactNode {
  const { row, open, onOpen } = props;
  return (
    <li>
      <button
        type="button"
        data-draft={row.draft.name}
        aria-current={open ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "-outline-offset-3 flex w-full items-center gap-3.5 px-5 py-3 text-left transition-colors",
          open ? "bg-selected" : "hover:bg-hover",
        )}
      >
        <IconTile name={row.changes?.icon ?? DEFAULT_METRIC_ICON} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <strong className="text-body font-semibold text-foreground">{row.title}</strong>
            <DraftMark />
          </span>
          <span className="truncate text-caption text-fg-2">
            {row.changes === undefined ? "New metric" : "Changes the published metric"}
          </span>
        </span>
      </button>
    </li>
  );
}

interface ListProps {
  readonly metrics: readonly Metric[];
  /** The metric shown in full, whose row is highlighted, unless a draft is open. */
  readonly current: string | undefined;
  readonly onPick: (name: string) => void;
  /** The drafts, after the metrics. */
  readonly drafts: readonly MetricDraftRow[];
  /** The draft shown in full, by name. */
  readonly openDraft: string | undefined;
  readonly onOpenDraft: (name: string) => void;
}

/** The metrics and drafts of each area, in the model's order, and areas that have only drafts last. */
function groupsOf(metrics: readonly Metric[], drafts: readonly MetricDraftRow[]) {
  const groups = new Map<string, { metrics: Metric[]; drafts: MetricDraftRow[] }>();
  const groupOf = (area: string) => {
    const group = groups.get(area) ?? { metrics: [], drafts: [] };
    groups.set(area, group);
    return group;
  };
  for (const metric of metrics) {
    groupOf(areaOf(metric)).metrics.push(metric);
  }
  for (const row of drafts) {
    groupOf(areaOf(row.draft)).drafts.push(row);
  }
  return groups;
}

interface MetricRowsProps extends ListProps {
  readonly byArea: boolean;
  /** The row to bring into view, for the metric the address named. */
  readonly scrollTo: string | undefined;
}

export function MetricRows({ byArea, scrollTo, ...props }: MetricRowsProps): ReactNode {
  const catalog = useRef<HTMLElement>(null);
  const groups = byArea ? groupsOf(props.metrics, props.drafts) : undefined;
  useEffect(() => {
    if (scrollTo === undefined) {
      return;
    }
    const rows = catalog.current?.querySelectorAll("[data-metric]") ?? [];
    const row = [...rows].find((element) => element.getAttribute("data-metric") === scrollTo);
    row?.scrollIntoView({ block: "center" });
  }, [scrollTo]);
  return (
    <section ref={catalog} aria-label="Metric list" className="flex flex-col gap-6">
      {groups === undefined || groups.size < 2 ? (
        <MetricList {...props} />
      ) : (
        [...groups].map(([area, group], index, all) => {
          const section = group.metrics[0]?.section;
          const first =
            section !== undefined && section !== all[index - 1]?.[1].metrics[0]?.section;
          const title = nameInWords(area);
          return (
            <div key={area} className="flex flex-col gap-2">
              {first ? <p className="text-caption font-medium text-fg-3">{section}</p> : null}
              <h2 className="text-body font-semibold text-fg-2">{title}</h2>
              <MetricList {...props} {...group} title={title} />
            </div>
          );
        })
      )}
    </section>
  );
}

function MetricList(props: ListProps & { readonly title?: string }): ReactNode {
  const { metrics, current, onPick, drafts, openDraft, onOpenDraft, title = "Metrics" } = props;
  return (
    <ul aria-label={title} className={cn(CARD, "divide-y overflow-hidden")}>
      {metrics.map((metric) => (
        <MetricRow
          key={metric.name}
          metric={metric}
          current={openDraft === undefined && metric.name === current}
          onPick={onPick}
        />
      ))}
      {drafts.map((row) => (
        <DraftRow
          key={row.draft.name}
          row={row}
          open={row.draft.name === openDraft}
          onOpen={() => {
            onOpenDraft(row.draft.name);
          }}
        />
      ))}
    </ul>
  );
}

/** The search box, a pill for each area when there is more than one, and a Show unlisted toggle. */
export function Toolbar({
  browse,
  areas,
  unlistedCount,
  showingUnlisted,
}: {
  browse: Browse;
  areas: readonly string[];
  unlistedCount: number;
  showingUnlisted: boolean;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <SearchBox
        label="Search metrics"
        size="medium"
        className="w-full max-w-[280px]"
        words={browse.query}
        onWords={browse.search}
      />
      {areas.length < 2 ? null : <AreaPills browse={browse} areas={areas} />}
      {unlistedCount === 0 ? null : (
        <Pill
          selected={showingUnlisted}
          onClick={() => {
            browse.showUnlisted(!showingUnlisted);
          }}
        >
          Show unlisted ({unlistedCount})
        </Pill>
      )}
    </div>
  );
}

function AreaPills({ browse, areas }: { browse: Browse; areas: readonly string[] }): ReactNode {
  return (
    <div role="group" aria-label="Areas" className="flex flex-wrap gap-1.5">
      {[undefined, ...areas].map((area) => (
        <Pill
          key={area ?? ""}
          selected={browse.area === area}
          onClick={() => {
            browse.showArea(area);
          }}
        >
          {area === undefined ? "All" : nameInWords(area)}
        </Pill>
      ))}
    </div>
  );
}

const NOTICE = cn(CARD, "flex flex-col items-center gap-1 px-6 py-10 text-center");

/** No metric matches what the person typed. */
export function NoMatch({ query, onClear }: { query: string; onClear: () => void }): ReactNode {
  return (
    <div className={NOTICE}>
      <Bird size={48} blinks className="mb-2" />
      <p className="text-label font-medium text-fg-2">No metrics match “{query.trim()}”.</p>
      <p className="mb-2 text-caption text-fg-3">Try another word for it, or clear the search.</p>
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        Clear search
      </Button>
    </div>
  );
}

/** The person's groups can query no metrics. */
export function NoMetrics(): ReactNode {
  const say = useWording(METRICS);
  return (
    <div className={NOTICE}>
      <BookOpenIcon className="mb-1 size-6 text-fg-3" aria-hidden="true" />
      <p className="text-label font-medium text-fg-2">No metrics here yet</p>
      <p className="text-caption text-fg-3">{say("noMetrics")}</p>
    </div>
  );
}
