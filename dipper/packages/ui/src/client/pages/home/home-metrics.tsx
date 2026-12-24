// Every number settles independently. A slow or failed query must leave the rest usable.
import { pathOf, todayIn, type HomeMetric, type HomeMetrics } from "@dipper/core/browser";
import { ChevronDownIcon, Clock3Icon, ClockAlertIcon } from "lucide-react";
import { useCallback, useEffect, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { HomeMetricAnswer } from "../../api.ts";
import { Kpi } from "../../components/kpi.tsx";
import { Sparkline } from "../../components/sparkline.tsx";
import { formatAsOf, pageAsOf } from "../../data/as-of.ts";
import { useLoad } from "../../data/load.ts";
import { periodLabel } from "../../data/periods.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { KpiSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { useDesk, type Desk } from "./desk.ts";
import { HomeMetricPicker } from "./home-metric-picker.tsx";
import { HomeRefresh } from "./home-refresh.tsx";
import { comparedLabel, progressNote, rangeTitle } from "./home-range-words.ts";

export const TILE_TITLE =
  "min-w-0 truncate text-left text-[13px] font-medium text-fg-2 outline-none hover:underline focus-visible:underline";
export function Why({ question }: { readonly question: string }): ReactNode {
  const { chat } = useDesk();
  if (!chat) {
    return null;
  }
  return (
    <button
      type="button"
      className="shrink-0 rounded-chip bg-sunken px-2 py-0.5 text-[12px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:absolute [@media(hover:hover)]:right-10 [@media(hover:hover)]:opacity-0 group-hover/tile:pointer-events-auto group-hover/tile:static group-hover/tile:opacity-100 group-focus-within/tile:pointer-events-auto group-focus-within/tile:static group-focus-within/tile:opacity-100"
      onClick={() => {
        chat.ask({ text: question });
      }}
    >
      Why?
    </button>
  );
}

function NumberBody({
  name,
  result,
  short,
}: {
  readonly name: string;
  readonly result: HomeMetricAnswer;
  readonly short: boolean;
}): ReactNode {
  if (!result.current.rows.length) {
    return <TileEmpty compact />;
  }
  return (
    <div className={cn("flex min-h-0 flex-1 gap-3", short ? "items-center" : "flex-col")}>
      <div className={short ? "desk-number min-w-0 flex-1" : "shrink-0"}>
        <Kpi id={`home-kpi-${name}`} field={name} result={result} compareNamed={false} />
      </div>
      <div className={short ? "desk-trend w-2/5" : "min-h-0 flex-1"}>
        <Sparkline
          id={`home-sparkline-${name}`}
          current={result.trend.current}
          previous={result.trend.previous}
          className={short ? "h-9" : "h-full max-h-28"}
        />
      </div>
    </div>
  );
}

export function whyNumber(home: HomeMetrics, title: string): string {
  return `Why did ${title} change over ${periodLabel(
    home.period.current,
  )} compared with ${periodLabel(home.period.previous)}?`;
}

function NumberReading({
  metric,
  home,
  short,
}: {
  readonly metric: HomeMetric;
  readonly home: HomeMetrics;
  readonly short: boolean;
}): ReactNode {
  const { api, revision, report } = useDesk();
  const { name, title } = metric;
  const read = useLoad(
    useCallback(async () => api.runHomeMetric(name), [api, name]),
    { again: revision },
  );
  useEffect(() => {
    report(name, read);
  }, [name, read, report]);
  const progress = progressNote(home);
  return (
    <>
      <div className="flex min-h-[22px] shrink-0 items-center gap-1.5 pr-5">
        <Link href={pathOf({ page: "metrics", metric: name })} title={title} className={TILE_TITLE}>
          {title}
        </Link>
        {progress === undefined ? null : (
          <span className="desk-progress shrink-0 text-[11px] text-fg-3" title={progress}>
            <Clock3Icon className="hidden size-3.5" aria-label="In progress" />
            <span>In progress</span>
          </span>
        )}
        <span className="ml-auto" />
        <Why question={whyNumber(home, title)} />
      </div>
      <Loaded load={read} tile={{ skeleton: <KpiSkeleton />, compact: true }}>
        {(result) => <NumberBody name={name} result={result} short={short} />}
      </Loaded>
    </>
  );
}

export function NumberWidget({
  name,
  short,
}: {
  readonly name: string;
  readonly short: boolean;
}): ReactNode {
  const { home } = useDesk();
  return (
    <Loaded load={home} tile={{ skeleton: <KpiSkeleton />, compact: true }}>
      {(list) => {
        const metric = list.metrics.find((each) => each.name === name);
        return metric === undefined ? (
          <p className="text-sm text-fg-2">This number isn’t available.</p>
        ) : (
          <NumberReading
            key={JSON.stringify(list.period)}
            metric={metric}
            home={list}
            short={short}
          />
        );
      }}
    </Loaded>
  );
}

function datesLabel(home: HomeMetrics): string {
  return [
    rangeTitle(home),
    periodLabel(home.period.current),
    comparedLabel(home),
    progressNote(home),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function HomeDates(): ReactNode {
  const { api, home, onNumbers, desktop } = useDesk();
  if (home.state === "loading") {
    return <span className="text-[13px] text-fg-3">Loading dates…</span>;
  }
  if (home.state === "failed") {
    return (
      <button
        type="button"
        title={home.message}
        onClick={home.retry}
        className="text-[13px] text-fg-2 hover:underline"
      >
        Retry numbers
      </button>
    );
  }
  const data = home.value;
  const picker = data.canChoose && desktop.canSave;
  const label = (
    <>
      <span className="text-fg-3">Dates</span> <span className="truncate">{rangeTitle(data)}</span>
      {picker ? <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
    </>
  );
  return (
    <>
      {picker ? (
        <HomeMetricPicker api={api} home={data} onChange={onNumbers} title={datesLabel(data)}>
          {label}
        </HomeMetricPicker>
      ) : (
        <span className="flex shrink-0 items-center gap-2 text-[13px]" title={datesLabel(data)}>
          {label}
        </span>
      )}
      {!data.metrics.length ? (
        <span className="flex shrink-0 gap-1 text-[13px] text-fg-2">
          <span className="sr-only">No metrics on Home yet.</span>
          <Link
            href={pathOf({ page: "metrics" })}
            className="font-medium text-brand-strong hover:underline"
          >
            Browse metrics
          </Link>
        </span>
      ) : null}
    </>
  );
}

export function freshness({
  home,
  reads,
  calendar,
  now,
}: Desk): { label: string; late: boolean } | undefined {
  if (home.state !== "loaded" || calendar.state !== "loaded") {
    return undefined;
  }
  const { metrics } = home.value;
  const selected = new Map(
    metrics.flatMap(({ name }) => {
      const read = reads.get(name);
      return read ? [[name, read] as const] : [];
    }),
  );
  if (
    selected.size !== metrics.length ||
    [...selected.values()].some((read) => read.state === "loading")
  ) {
    return undefined;
  }
  const time = pageAsOf(selected);
  if (time === undefined) {
    return undefined;
  }
  const { timezone } = calendar.value;
  return {
    label: `As of ${formatAsOf(time, timezone, now)}`,
    late: todayIn(timezone, new Date(time)) < todayIn(timezone, now),
  };
}

function mayRefresh(home: Desk["home"]): boolean {
  return home.state === "loaded" && home.value.canRefresh;
}

export function Freshness({ widget = false }: { readonly widget?: boolean }): ReactNode {
  const desk = useDesk();
  const info = freshness(desk);
  const { late = false, label } = info ?? {};
  const { home, api, refresh } = desk;
  const canRefresh = mayRefresh(home);
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 text-[12.5px] whitespace-nowrap text-fg-3",
        late && "text-warning",
        widget && "h-full justify-center text-sm",
      )}
    >
      {late ? <ClockAlertIcon aria-hidden="true" className="size-4" /> : null}
      {label ?? (widget ? "No freshness time yet" : null)}
      {canRefresh ? <HomeRefresh api={api} onDone={refresh} /> : null}
    </div>
  );
}
