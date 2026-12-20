import {
  prepareMap,
  mapChart,
  type MapComponent,
  type DatasetResult,
  type Column,
  type MetroMap,
} from "@dipper/core/browser";
import { ArrowLeftIcon, ChevronDownIcon, Table2Icon, MapIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { formatCount } from "../../data/format.ts";
import { usePage } from "../../page.ts";
import { useReadingChat } from "../../page-chat.ts";
import { metroQuestion, type MetroQuestion } from "./metro-question.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty, TileError } from "../../states/tile-states.tsx";
import { DataTable } from "../data-table.tsx";
import { loadedValue, useDataset } from "../dataset.ts";
import { Frame } from "../frame.tsx";
import { MENU_ITEM } from "../more-menu.tsx";
import type { Drawing } from "./drawing.ts";
import {
  mapMetrics,
  scaleOf,
  shapes,
  states,
  titles,
  plurals,
  type Level,
  tableData,
  withShape,
  type Selection,
  type Linked,
  type Metric,
} from "./metro-data.ts";
import { comparisonColumns, MetroComparison } from "./metro-comparison.tsx";
import { MetroPlot } from "./metro-plot.tsx";

function MapHeader({
  toolbar,
  main,
  metrics,
  choose,
  table,
  toggle,
  level,
}: {
  toolbar: (el: HTMLDivElement | null) => void;
  level: Level;
  main: Metric;
  metrics: Metric[];
  choose: (metric: Metric) => void;
  table: boolean;
  toggle: () => void;
}): ReactNode {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      {metrics.length > 1 && !table ? (
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1.5 rounded-md text-left text-sm font-semibold hover:text-fg-2">
            <span className="line-clamp-2 wrap-anywhere">{main.title}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-fg-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {metrics.map((k) => (
              <DropdownMenuItem
                className={MENU_ITEM}
                key={k.key}
                onSelect={() => {
                  choose(k);
                }}
              >
                {k.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="line-clamp-2 wrap-anywhere text-sm font-semibold">
          {table ? `${titles[level]} comparison` : main.title}
        </span>
      )}
      <div className="flex shrink-0 items-center">
        <div ref={toolbar} />
        <button
          type="button"
          aria-label={table ? "Map" : "Table"}
          title={table ? "Map" : "Table"}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-fg-2 hover:bg-hover pointer-coarse:h-10 pointer-coarse:min-w-10 pointer-coarse:justify-center"
          onClick={toggle}
        >
          {table ? <MapIcon className="size-4" /> : <Table2Icon className="size-4" />}
          <span className="hidden @[400px]/map:inline">{table ? "Map" : "Table"}</span>
        </button>
      </div>
    </div>
  );
}

function useColumns() {
  const ref = useRef<HTMLDivElement>(null);
  const [count, set] = useState(3);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const measure = () => {
      if (el.clientWidth > 0) {
        set(comparisonColumns(el.clientWidth));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { ref, count };
}

const narrowTable = { cells: { $name: { width: 164 } } };

function FullTable({
  link,
  narrow,
  population,
}: {
  link: Linked;
  narrow: boolean;
  population: Column | undefined;
}): ReactNode {
  const ranked = link.metros.toSorted((a, b) => link.main.read(b) - link.main.read(a));
  const result = tableData(ranked, link.fields, population, link.level);
  const formats = Object.fromEntries(link.fields.map((f) => [f.key, f.format]));
  return (
    <DataTable result={result} formats={{ formats }} painted={narrow ? narrowTable : undefined} />
  );
}

function Footer({
  unmatched,
  link,
  table,
}: {
  unmatched: number;
  link: Linked;
  table: boolean;
}): ReactNode {
  const indexed = table ? link.fields.some((f) => f.key === "$index") : link.main.key === "$index";
  return (
    <footer className="flex flex-wrap justify-between gap-x-2 text-xs text-fg-3">
      <span>
        {indexed ? "1× = average per resident across " : ""}
        {formatCount(link.metros.length)} mapped{" "}
        {link.metros.length === 1 ? link.level : plurals[link.level]}
        {unmatched > 0 && ` · Rows without a ${link.level}: ${formatCount(unmatched)} (excluded)`}
      </span>
      <span className="hidden @[648px]/map:block">
        US Census Bureau · 2024 {link.level === "city" ? "places" : "boundaries"}
      </span>
    </footer>
  );
}

function useSelection(interactive: boolean) {
  const [hover, show] = useState<Selection>();
  const [fixed, setFixed] = useState<Selection>();
  const pin = (hit: Selection) => {
    show(undefined);
    setFixed((last) => (last?.code === hit.code ? undefined : hit));
  };
  const clear = useCallback(() => {
    show(undefined);
    setFixed(undefined);
  }, []);
  // A pinned action stays put as the pointer crosses another metro on the way to it.
  const active = interactive ? (fixed ?? hover) : (hover ?? fixed);
  return { active, show, pin, pinned: fixed?.code, clear };
}

interface View {
  level: Level;
  state: string | undefined;
  drill: Linked["drill"];
  metric?: string | undefined;
  choose?: (key: string) => void;
}
const initial: View = { level: "metro", state: undefined, drill: undefined };
interface MarketsProps {
  artwork: Linked["artwork"];
  view: View;
  component: MapComponent;
  data: MetroMap;
  columns: Column[];
  question: MetroQuestion | undefined;
}

function useControls(view: View, question: MetroQuestion | undefined) {
  const [table, open] = useState(false);
  const [key, setKey] = useState<string>();
  const selection = useSelection(Boolean(question ?? view.drill));
  const choose = (m: Metric) => {
    setKey(m.key);
    view.choose?.(m.key);
    selection.clear();
  };
  const toggle = () => {
    open(!table);
    selection.clear();
  };

  return { table, key, selection, choose, toggle };
}

function Markets({
  component: c,
  data,
  columns,
  question,
  view,
  artwork,
}: MarketsProps): ReactNode {
  const { ref, count } = useColumns();
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const { table, key, selection, choose, toggle } = useControls(view, question);
  const metrics = useMemo(() => mapMetrics(c, columns, view.level), [c, columns, view.level]);
  const metros = useMemo(() => data.markets.map((m) => withShape(m, artwork)), [data, artwork]);
  const main = metrics.find((m) => m.key === (view.metric ?? key)) ?? metrics[0];
  if (!main) {
    return <TileEmpty />;
  }
  const scale = scaleOf(main, metros);
  const fields = [main, ...metrics.filter((m) => m.key !== main.key)];
  const link: Linked = { ...view, ...selection, artwork, metros, main, fields, fill: scale.fill };
  return (
    <div
      ref={ref}
      className="@container/map flex h-full min-w-0 flex-col gap-2"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          selection.clear();
        }
      }}
    >
      <MapHeader
        toolbar={setToolbar}
        level={view.level}
        main={main}
        metrics={metrics}
        choose={choose}
        toggle={toggle}
        table={table}
      />
      {table ? (
        <div className="min-h-0 flex-1">
          <FullTable
            narrow={count === 0}
            link={link}
            population={columns.find((col) => col.name === c.population)}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-5">
          <MetroPlot toolbar={toolbar} link={link} scale={scale} question={question} />
          {count > 0 && c.sidebar !== false && (
            <MetroComparison key={JSON.stringify([main.key, count])} link={link} count={count} />
          )}
        </div>
      )}
      <Footer unmatched={data.unmatched} link={link} table={table} />
    </div>
  );
}

interface ContentProps {
  view?: View;
  component: MapComponent;
  result: DatasetResult;
  question?: MetroQuestion | undefined;
}

// Most dashboards never drill down. Keep county artwork out of their initial bundle.
const CountyContent = lazy(async () => {
  const { counties, nationalCounties } = await import("./county-shapes.ts");
  return {
    default: (props: ContentProps) => (
      <LayerContent
        {...props}
        artwork={props.view?.state === undefined ? nationalCounties : counties}
      />
    ),
  };
});
const CityContent = lazy(async () => {
  const { places } = await import("./city-shapes.ts");
  return { default: (props: ContentProps) => <LayerContent {...props} artwork={places} /> };
});
export function MapContent(props: ContentProps): ReactNode {
  const level = props.view?.level ?? mapChart.levelOf(props.component);
  if (level === "county" || level === "city") {
    return (
      <Suspense fallback={<ChartSkeleton plot={null} />}>
        {level === "city" ? <CityContent {...props} /> : <CountyContent {...props} />}
      </Suspense>
    );
  }
  return <LayerContent {...props} artwork={level === "state" ? states : shapes} />;
}

function LayerContent({
  component,
  result,
  question,
  view = { ...initial, level: mapChart.levelOf(component) },
  artwork,
}: ContentProps & { artwork: Linked["artwork"] }): ReactNode {
  const fips = view.state !== undefined ? states.get(view.state)?.fips : undefined;
  const data = prepareMap(component, result, artwork, view.level, fips);
  if ("problem" in data) {
    return <TileError message={data.problem} />;
  }
  if (!data.markets.length) {
    return <TileEmpty />;
  }
  return (
    <Markets
      artwork={artwork}
      view={view}
      component={component}
      data={data}
      columns={result.columns}
      question={question}
    />
  );
}

function useGeography(component: MapComponent) {
  const [mode, setMode] = useState<"metro" | "state">("metro");
  const [state, drill] = useState<string>();
  const [metric, choose] = useState<string>();
  const layers = mapChart.layers(component);
  const active = layers.find((layer) => layer.level === (state !== undefined ? "county" : mode));
  const level = active?.level ?? mapChart.levelOf(component);
  const view: View = {
    level,
    metric,
    choose,
    state: level === "county" ? state : undefined,
    drill: level === "state" && component.counties ? drill : undefined,
  };
  const select = (next: "metro" | "state") => {
    drill(undefined);
    setMode(next);
  };
  return {
    view,
    select,
    card: active?.component ?? component,
    switchable: component.states !== undefined,
  };
}

function StateMenu({ open, card }: { open: (code: string) => void; card: MapComponent }) {
  const result = loadedValue(useDataset(card.dataset));
  if (!result || result.current.truncated) {
    return null;
  }
  const available = new Set(result.current.rows.map((row) => row[mapChart.fieldOf(card)]));
  const choices = [...states]
    .filter(([code]) => available.has(code))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
  if (!choices.length) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1 rounded-md px-1 py-1.5 text-fg-2 hover:bg-hover pointer-coarse:py-2.5">
        <span className="truncate">Counties by state</span>
        <ChevronDownIcon className="size-4 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {choices.map(([code, region]) => (
          <DropdownMenuItem
            key={code}
            className={MENU_ITEM}
            onSelect={() => {
              open(code);
            }}
          >
            {region.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Geography({ view, select, card, switchable }: ReturnType<typeof useGeography>) {
  const { state, level } = view;
  const focus = useRef<HTMLButtonElement>(null);
  const previous = useRef(state);
  useLayoutEffect(() => {
    if (previous.current !== state) {
      focus.current?.focus({ preventScroll: true });
      previous.current = state;
    }
  }, [state]);
  return (
    <div className="flex items-center gap-2 text-xs font-medium">
      {state !== undefined ? (
        <>
          <button
            type="button"
            ref={focus}
            aria-label="Back to states"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-fg-2 hover:bg-hover"
            onClick={() => {
              select("state");
            }}
          >
            <ArrowLeftIcon className="size-4" />
            States
          </button>
          <span aria-live="polite">{states.get(state)?.name} counties</span>
        </>
      ) : (
        switchable && (
          <div
            role="group"
            aria-label="Geography"
            className="inline-flex rounded-lg bg-sunken p-0.5"
          >
            {(["metro", "state"] as const).map((key) => (
              <button
                type="button"
                key={key}
                ref={key === "state" ? focus : undefined}
                aria-pressed={level === key}
                className="rounded-md px-3 py-1.5 text-fg-2 hover:text-fg aria-pressed:bg-card aria-pressed:text-fg aria-pressed:shadow-card pointer-coarse:py-2.5"
                onClick={() => {
                  select(key);
                }}
              >
                {titles[key]}s
              </button>
            ))}
          </div>
        )
      )}
      {view.drill && <StateMenu open={view.drill} card={card} />}
    </div>
  );
}

function MapView({ component }: { component: MapComponent }): ReactNode {
  const { view, select, card, switchable } = useGeography(component);
  const load = useDataset(card.dataset);
  const page = usePage();
  const choose = useReadingChat()?.askAboutBar;
  useReportDrawn(component.id, load.state !== "loading");
  return (
    <Frame
      id={component.id}
      title={
        component.title ??
        (component.states ? "US markets" : `US ${plurals[mapChart.levelOf(component)]}`)
      }
      dataset={card.dataset}
    >
      <div className="flex h-full min-w-0 flex-col gap-2">
        {(component.states ?? component.counties) && (
          <Geography view={view} select={select} card={card} switchable={switchable} />
        )}
        <div className="min-h-0 flex-1">
          <Loaded load={load} tile={{ skeleton: <ChartSkeleton plot={null} /> }}>
            {(result) => (
              <MapContent
                key={view.state ?? view.level}
                view={view}
                component={card}
                result={result}
                question={metroQuestion(page, card, result, choose)}
              />
            )}
          </Loaded>
        </div>
      </div>
    </Frame>
  );
}
export const drawMap = (component: MapComponent): Drawing => ({
  view: <MapView component={component} />,
  answerHeight: "h-96",
});
