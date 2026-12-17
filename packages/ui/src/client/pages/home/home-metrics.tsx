// Home's number tiles (concept/interface.md#home): each shows a metric's value over the last 7
// completed days or the weeks or months the person chose, its change from the same length of
// time before, and a small line of both. A current week or month is marked as in
// progress on the line that names the days and on every tile. home.metric.list names the
// metrics and the days without running a query, so the grid draws at once, and each tile then
// reads its own number, so one that is slow, fails, or is restricted leaves the others alone.
import {
  HOME_METRICS,
  pathOf,
  type CalendarResult,
  type HomeMetric,
  type HomeMetrics,
} from "@dipper/core/browser";
import { ArrowRightIcon, ChartLineIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Api, HomeMetricAnswer } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Kpi } from "../../components/kpi.tsx";
import { MetricIcon } from "../../components/metric-icon.tsx";
import { Sparkline } from "../../components/sparkline.tsx";
import { formatAsOf, pageAsOf } from "../../data/as-of.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { periodLabel } from "../../data/periods.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat, type PageChat } from "../../page-chat.ts";
import { Block, KpiSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty } from "../../states/tile-states.tsx";
import { HomeMetricPicker, type HomeMetricPickerApi } from "./home-metric-picker.tsx";
import { Callout, Section } from "./home-parts.tsx";
import { HomeRefresh, type HomeRefreshApi } from "./home-refresh.tsx";
import { comparedLabel, progressNote, rangeTitle } from "./home-range-words.ts";

export type HomeMetricsApi = Pick<Api, "listHomeMetrics" | "runHomeMetric"> &
  HomeMetricPickerApi &
  HomeRefreshApi;

const TITLE = "Metrics";

/** Each tile's number as it loads, by the metric's name. */
type Numbers = ReadonlyMap<string, Load<HomeMetricAnswer>>;

interface HomeMetricsProps {
  readonly api: HomeMetricsApi;
  /** The client's time zone, for the time the numbers are complete up to. */
  readonly calendar: Load<CalendarResult>;
  readonly now: Date;
}

export function HomeMetricsSection({ api, calendar, now }: HomeMetricsProps): ReactNode {
  // Each read is a new list, even one equal to the last, so a choice made here never outlasts it.
  const list = useLoad(
    useCallback(async () => api.listHomeMetrics(), [api]),
    { keepEqual: false },
  );
  // What the person chose in the picker, and the list it changed. Once the list is read again,
  // as after Dipper's chat changes the metrics, the list is newer and wins.
  const [changed, setChanged] = useState<{
    readonly from: HomeMetrics;
    readonly home: HomeMetrics;
  }>();
  switch (list.state) {
    // Home still works where the metrics can't be read, as with no Cube behind the server.
    case "failed":
      return null;
    case "loading":
      return (
        <Section title={TITLE} icon={ChartLineIcon}>
          <TileGrid>
            <Tile title={null}>
              <TileSkeleton />
            </Tile>
          </TileGrid>
        </Section>
      );
    case "loaded": {
      const home = changed?.from === list.value ? changed.home : list.value;
      const onChange = (next: HomeMetrics): void => {
        setChanged({ from: list.value, home: next });
      };
      // Without a database there is nowhere to keep a choice, so there is nothing to choose.
      const picker = home.canChoose ? (
        <HomeMetricPicker api={api} home={home} onChange={onChange} />
      ) : undefined;
      return home.metrics.length === 0 ? (
        <NoMetrics picker={picker} />
      ) : (
        <Tiles
          key={JSON.stringify(home.period)}
          list={home}
          api={api}
          calendar={calendar}
          now={now}
          picker={picker}
        />
      );
    }
  }
}

/** What the section says when Home has no metrics the person can query. */
function NoMetrics({ picker }: { readonly picker: ReactNode }): ReactNode {
  return (
    <Section title={TITLE} icon={ChartLineIcon} action={picker}>
      <Callout>
        <p>
          {picker === undefined
            ? `No metrics on Home yet. Your workspace can name up to ${String(HOME_METRICS)} to show here.`
            : `No metrics on Home yet. Choose up to ${String(HOME_METRICS)} to keep an eye on, with the button above.`}
        </p>
        <Link href={pathOf({ page: "metrics" })} className="font-medium text-brand hover:underline">
          Browse metrics
        </Link>
      </Callout>
    </Section>
  );
}

interface TilesProps extends HomeMetricsProps {
  readonly list: HomeMetrics;
  /** The button that chooses the metrics, where a choice can be kept. */
  readonly picker: ReactNode;
}

function Tiles({ list, api, calendar, now, picker }: TilesProps): ReactNode {
  const [numbers, setNumbers] = useState<Numbers>(new Map());
  const report = useCallback((name: string, load: Load<HomeMetricAnswer>) => {
    setNumbers((before) => new Map(before).set(name, load));
  }, []);
  // Counts the refreshes the person asked for, so each tile reads its number again after one.
  const [refreshes, setRefreshes] = useState(0);
  const refresh = list.canRefresh ? (
    <HomeRefresh
      api={api}
      onDone={() => {
        setRefreshes((before) => before + 1);
      }}
    />
  ) : undefined;
  return (
    <Section title={TITLE} icon={ChartLineIcon} action={picker}>
      <Days home={list} asOf={asOfText(list, numbers, calendar, now)} refresh={refresh} />
      <TileGrid>
        {list.metrics.map((metric) => (
          <MetricTile
            key={metric.name}
            metric={metric}
            api={api}
            progress={progressNote(list)}
            again={refreshes}
            onLoad={report}
          />
        ))}
      </TileGrid>
    </Section>
  );
}

/**
 * "As of 6:00 AM", once every tile has answered: the oldest time among the numbers that loaded.
 * Nothing while one still loads, or when the client's time zone isn't known.
 */
function asOfText(
  list: HomeMetrics,
  numbers: Numbers,
  calendar: Load<CalendarResult>,
  now: Date,
): string | undefined {
  const answered = list.metrics.every(
    ({ name }) => (numbers.get(name)?.state ?? "loading") !== "loading",
  );
  // A metric the person just took off Home may still have a number here, which doesn't count.
  const shown = new Map(
    list.metrics.flatMap(({ name }): [string, Load<HomeMetricAnswer>][] => {
      const load = numbers.get(name);
      return load === undefined ? [] : [[name, load]];
    }),
  );
  const asOf = answered ? pageAsOf(shown) : undefined;
  return asOf === undefined || calendar.state !== "loaded"
    ? undefined
    : `As of ${formatAsOf(asOf, calendar.value.timezone, now)}`;
}

interface DaysProps {
  readonly home: HomeMetrics;
  readonly asOf: string | undefined;
  /** The button that reads the numbers again, for a person who may. */
  readonly refresh: ReactNode;
}

/**
 * The days every tile covers and the days they are compared with, then a line for a week or month
 * still in progress, and on the right the time the numbers are complete up to and the button that
 * reads them again.
 */
function Days({ home, asOf, refresh }: DaysProps): ReactNode {
  const progress = progressNote(home);
  return (
    <div className="flex flex-col gap-1 text-[13px] text-fg-2">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span>
          <span className="font-medium text-foreground">{rangeTitle(home)}</span>
          {` · ${periodLabel(home.period.current)} · ${comparedLabel(home)}`}
        </span>
        <span className="flex items-baseline gap-1.5 text-fg-3">
          {asOf}
          {refresh}
        </span>
      </p>
      {progress === undefined ? null : <p>{progress}</p>}
    </div>
  );
}

/** Four tiles across, and two when the chat narrows the page. */
function TileGrid({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="@container">
      <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">{children}</ul>
    </div>
  );
}

interface TileProps {
  /** The metric's heading, or null for the stand-in tile while the list loads. */
  readonly title: ReactNode;
  readonly children: ReactNode;
}

function Tile({ title, children }: TileProps): ReactNode {
  return (
    <li className="group/tile relative flex min-h-[132px] min-w-0 flex-col gap-2 overflow-hidden rounded-card bg-card p-4 shadow-card">
      {title}
      <div className="min-h-0 min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** A tile's number and its small line while they load, in the space they will take. */
function TileSkeleton(): ReactNode {
  return (
    <div className="flex h-full flex-col gap-2">
      <div className="min-h-0 flex-1">
        <KpiSkeleton />
      </div>
      <Block className="h-10 w-full" />
    </div>
  );
}

interface AskWhyProps {
  readonly title: string;
  readonly onAsk: PageChat["ask"];
}

/**
 * A question about the tile's number, for the chat. It takes no room and shows only while the
 * pointer or the keyboard is on the tile, so eight tiles don't repeat it.
 */
function AskWhy({ title, onAsk }: AskWhyProps): ReactNode {
  return (
    <button
      type="button"
      data-dipper-next={`Why did ${title} change?`}
      onClick={() => {
        onAsk({ text: `Why did ${title} change?` });
      }}
      className="group/ask absolute right-3 bottom-3 flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-[12.5px] font-medium text-fg-2 opacity-0 shadow-card group-hover/tile:opacity-100 hover:text-foreground focus-visible:opacity-100 motion-safe:translate-y-0.5 motion-safe:transition-[opacity,translate,color] motion-safe:duration-150 motion-safe:group-hover/tile:translate-y-0 motion-safe:focus-visible:translate-y-0"
    >
      Why did this change?
      <ArrowRightIcon
        aria-hidden="true"
        className="size-3.5 text-brand-strong motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover/ask:translate-x-0.5"
      />
    </button>
  );
}

interface MetricTileProps {
  readonly metric: HomeMetric;
  readonly api: HomeMetricsApi;
  /** What to say of the current week or month, when the tile's number includes it. */
  readonly progress: string | undefined;
  /** A count that makes the tile read its number again each time it changes. */
  readonly again: number;
  /** Told of the tile's number each time it changes, for the section's "As of". */
  readonly onLoad: (name: string, load: Load<HomeMetricAnswer>) => void;
}

function MetricTile({ metric, api, progress, again, onLoad }: MetricTileProps): ReactNode {
  const { name, title, icon } = metric;
  const load = useLoad(
    useCallback(async () => api.runHomeMetric(name), [api, name]),
    { again },
  );
  useEffect(() => {
    onLoad(name, load);
  }, [onLoad, name, load]);
  const ask = usePageChat()?.ask;
  const heading = (
    <h3 className="flex items-start gap-2 text-[13.5px] leading-snug font-medium text-fg-2">
      <MetricIcon name={icon} className="mt-0.5 size-4 shrink-0" />
      <Link
        href={pathOf({ page: "metrics", metric: name })}
        className="line-clamp-2 min-w-0 break-words hover:underline"
      >
        {title}
      </Link>
      {progress === undefined ? null : (
        <span
          title={progress}
          className="ml-auto shrink-0 rounded-full bg-sunken px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-fg-2"
        >
          In progress
        </span>
      )}
    </h3>
  );
  return (
    <Tile title={heading}>
      <Loaded load={load} tile={{ skeleton: <TileSkeleton />, compact: true }}>
        {(result) =>
          result.current.rows.length === 0 ? (
            <TileEmpty compact />
          ) : (
            <div className="flex h-full min-w-0 flex-col gap-2">
              <div className="min-h-0 min-w-0 flex-1">
                <Kpi id={`home-kpi-${name}`} field={name} result={result} large />
              </div>
              <Sparkline
                id={`home-sparkline-${name}`}
                current={result.trend.current}
                previous={result.trend.previous}
              />
              {ask === undefined ? null : <AskWhy title={title} onAsk={ask} />}
            </div>
          )
        }
      </Loaded>
    </Tile>
  );
}
