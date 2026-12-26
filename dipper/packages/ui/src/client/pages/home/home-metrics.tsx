// Every number settles independently. A slow or failed query must leave the rest usable.
import {
  COMPARES,
  pathOf,
  ruleText,
  todayIn,
  type HomeMetric,
  type HomeMetrics,
} from "@dipper/core/browser";
import { ChevronDownIcon, ClockAlertIcon } from "lucide-react";
import { useCallback, useEffect, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { HomeMetricAnswer } from "../../api.ts";
import { Kpi } from "../../components/kpi.tsx";
import { Sparkline } from "../../components/sparkline.tsx";
import { formatAsOf, pageAsOf } from "../../data/as-of.ts";
import { useLoad } from "../../data/load.ts";
import { datesLabel } from "../../data/periods.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { KpiSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { useDesk, type Desk } from "./desk.ts";
import { HomeDatePicker } from "./home-date-picker.tsx";
import { HomeRefresh } from "./home-refresh.tsx";

export const TILE_TITLE =
  "min-w-0 truncate text-left text-label font-semibold text-foreground hover:underline";
export function Why({ question }: { readonly question: string }): ReactNode {
  const { chat } = useDesk();
  if (!chat) {
    return null;
  }
  return (
    <button
      type="button"
      className="shrink-0 rounded-chip bg-sunken px-2 py-0.5 text-caption font-medium text-foreground hover:bg-hover [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:absolute [@media(hover:hover)]:right-10 [@media(hover:hover)]:opacity-0 group-hover/tile:pointer-events-auto group-hover/tile:static group-hover/tile:opacity-100 group-focus-within/tile:pointer-events-auto group-focus-within/tile:static group-focus-within/tile:opacity-100"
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

export function whyNumber({ period }: Pick<HomeMetrics, "period">, title: string): string {
  const dates = datesLabel(period.current);
  return period.previous === null
    ? `What stands out about ${title} over these dates: ${dates}?`
    : `Why did ${title} change over ${dates} compared with ${datesLabel(period.previous)}?`;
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
  return (
    <>
      <div className="flex min-h-[22px] shrink-0 items-center gap-1.5 pr-5">
        <Link href={pathOf({ page: "metrics", metric: name })} title={title} className={TILE_TITLE}>
          {title}
        </Link>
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
          <p className="text-body text-fg-2">This number isn’t available.</p>
        ) : (
          <NumberReading
            key={JSON.stringify([list.range, list.period])}
            metric={metric}
            home={list}
            short={short}
          />
        );
      }}
    </Loaded>
  );
}

/** Such as "Month to date · Nov 1 – 5, 2026 · vs. previous period, Oct 1 – 5, 2026". */
function datesTitle({ range, period }: HomeMetrics): string {
  const compare = COMPARES.find(({ value }) => value === range?.compare);
  const compared =
    compare === undefined || period.previous === null
      ? []
      : [`vs. ${compare.label.toLowerCase()}, ${datesLabel(period.previous)}`];
  // A rule such as "All dates" is its own dates.
  const dates = new Set([ruleText(range), datesLabel(period.current)]);
  return [...dates, ...compared].join(" · ");
}

export function HomeDates(): ReactNode {
  const { home, onNumbers, desktop, calendar } = useDesk();
  if (home.state === "loading") {
    return <span className="text-label text-fg-3">Loading dates…</span>;
  }
  if (home.state === "failed") {
    return (
      <button
        type="button"
        title={home.message}
        onClick={home.retry}
        className="text-label text-fg-2 hover:underline"
      >
        Retry numbers
      </button>
    );
  }
  const data = home.value;
  const days = calendar.state === "loaded" ? calendar.value : undefined;
  const picker = data.canChoose && desktop.canSave ? days : undefined;
  const label = (
    <>
      <span className="text-fg-3">Dates</span>{" "}
      <span className="truncate">{ruleText(data.range)}</span>
      {picker === undefined ? null : (
        <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
      )}
    </>
  );
  return (
    <>
      {picker === undefined ? (
        <span className="flex shrink-0 items-center gap-2 text-label" title={datesTitle(data)}>
          {label}
        </span>
      ) : (
        <HomeDatePicker home={data} calendar={picker} onChange={onNumbers} title={datesTitle(data)}>
          {label}
        </HomeDatePicker>
      )}
      {!data.metrics.length ? (
        <span className="flex shrink-0 gap-1 text-label text-fg-2">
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
        "flex shrink-0 items-center gap-1 text-caption whitespace-nowrap text-fg-3",
        late && "text-warning",
        widget && "h-full justify-center text-body",
      )}
    >
      {late ? <ClockAlertIcon aria-hidden="true" className="size-4" /> : null}
      {label ?? (widget ? "No freshness time yet" : null)}
      {canRefresh ? <HomeRefresh api={api} onDone={refresh} /> : null}
    </div>
  );
}
